import fs from 'node:fs';
import path from 'node:path';
import { BlanketService } from './service.js';
import { DynamoStore } from './store/dynamo.js';
import { WeatherService } from './domain/weather.js';
import { errorPayload, handleApi } from './http/router.js';
import { cacheControlFor, contentTypeFor, resolveWebPath } from './http/static.js';

/**
 * AWS Lambda entry point (bundled to CJS by infra/scripts/build-lambda.mjs).
 *
 * One Lambda behind a Function URL does three jobs, so the demo runs from a single origin:
 *   - /api/*            JSON API (same router as the local Node server)
 *   - /api/events       Server-Sent Events, streamed through Lambda response streaming;
 *                       since Lambda instances don't share memory, this stream watches the
 *                       Events table for new rows and nudges every connected board to refresh
 *   - everything else   the built React app (served from ./web inside the deployment package)
 */

interface LambdaUrlEvent {
  rawPath?: string;
  rawQueryString?: string;
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext?: { http?: { method?: string; path?: string } };
  httpMethod?: string;
  queryStringParameters?: Record<string, string> | null;
}

interface LambdaContext {
  getRemainingTimeInMillis?: () => number;
}

interface StreamMetadata {
  statusCode: number;
  headers: Record<string, string>;
}

interface LambdaStream {
  write(chunk: string | Buffer): boolean;
  end(chunk?: string | Buffer): void;
  finished?(): Promise<void>;
  on?(event: string, listener: (...args: any[]) => void): unknown;
}

declare const awslambda: {
  streamifyResponse(
    handler: (event: LambdaUrlEvent, responseStream: LambdaStream, context: LambdaContext) => Promise<void>,
  ): unknown;
  HttpResponseStream: {
    from(stream: LambdaStream, metadata: StreamMetadata): LambdaStream;
  };
};

const service = new BlanketService({
  store: new DynamoStore(),
  forecast: process.env.WEATHER === 'off' ? undefined : new WeatherService(),
});

// The web app is copied next to the bundle (lambda-dist/web) at build time.
const WEB_ROOT = path.join(__dirname, 'web');
const webCache = new Map<string, Buffer>();

let seeded: Promise<void> | null = null;
function ensureSeeded(): Promise<void> {
  if (!seeded) {
    seeded = service.seedIfEmpty().catch((err) => {
      console.error('[lambda] seeding failed', err);
      seeded = null; // let the next request try again
    });
  }
  return seeded;
}

/**
 * Expired leases must be released even when nobody presses a button. Lambda has no long-lived
 * timer, so we sweep from three cheap places: the EventBridge schedule in the CDK stack (every
 * minute), every API request (throttled to once per 15s per warm instance), and the open SSE
 * loop (also every 15s while a board is watching). releaseExpiredClaims is transactional, so
 * overlapping sweeps on different instances are harmless.
 */
let lastSweepAt = 0;
async function sweepIfDue(): Promise<void> {
  const now = Date.now();
  if (now - lastSweepAt < 15_000) return;
  lastSweepAt = now;
  try {
    const res = await service.sweep();
    if (res.released.length) console.log(`[lambda] expiry sweep released ${res.released.length} claim(s)`);
  } catch (err) {
    console.error('[lambda] expiry sweep failed', err);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function respond(
  responseStream: LambdaStream,
  statusCode: number,
  headers: Record<string, string>,
  body: Buffer | string,
): Promise<void> {
  const out = awslambda.HttpResponseStream.from(responseStream, { statusCode, headers });
  // HttpResponseStream writes the status/header prelude on the first write() call.
  // Calling end(body) directly skips the prelude and Function URL answers 502.
  out.write(body);
  out.end();
  try {
    await out.finished?.();
  } catch {
    /* the client may have gone away; nothing left to do */
  }
}

function json(responseStream: LambdaStream, statusCode: number, body: unknown): Promise<void> {
  return respond(
    responseStream,
    statusCode,
    { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    JSON.stringify(body),
  );
}

/** Long-lived SSE stream. Watches for new Events rows so every open board refreshes within ~1.5s. */
async function streamEvents(responseStream: LambdaStream, context: LambdaContext): Promise<void> {
  const out = awslambda.HttpResponseStream.from(responseStream, {
    statusCode: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
    },
  });
  const started = Date.now();
  // Function URLs allow up to 15 minutes per stream, and Lambda keeps billing/running a
  // streamed response even if the client disconnects. Recycle after 60 s so an abandoned
  // tab frees its concurrency slot quickly (new AWS accounts default to 10 concurrent
  // executions); EventSource reconnects automatically after the `retry` hint below.
  const MAX_STREAM_MS = 60_000;
  let closed = false;
  out.on?.('close', () => {
    closed = true;
  });
  out.on?.('error', () => {
    closed = true;
  });
  const write = (chunk: string): void => {
    if (closed) return;
    try {
      out.write(chunk);
    } catch {
      closed = true;
    }
  };

  write(`retry: 1500\nevent: hello\ndata: ${JSON.stringify({ type: 'hello', at: started })}\n\n`);
  let lastChange = started;
  let lastPing = Date.now();
  try {
    await ensureSeeded();
  } catch {
    /* ignore */
  }

  while (!closed) {
    await sleep(1500);
    if (closed) break;
    if (Date.now() - started > MAX_STREAM_MS) break;
    if (context.getRemainingTimeInMillis && context.getRemainingTimeInMillis() < 4000) break;
    await sweepIfDue();
    try {
      const events = await service.ctx.store.all('Events');
      let newest = lastChange;
      for (const e of events) {
        const t = typeof e.time === 'number' ? e.time : 0;
        if (t > newest) newest = t;
      }
      if (newest > lastChange) {
        lastChange = newest;
        write(`event: change\ndata: ${JSON.stringify({ type: 'change', kind: 'remote', at: newest })}\n\n`);
        lastPing = Date.now();
      } else if (Date.now() - lastPing > 15_000) {
        write(`: ping ${Date.now()}\n\n`);
        lastPing = Date.now();
      }
    } catch (err) {
      console.error('[lambda] event poll failed', err);
    }
  }
  try {
    out.end();
    await out.finished?.();
  } catch {
    /* ignore */
  }
}

async function serveWeb(responseStream: LambdaStream, rawPath: string, method: string): Promise<void> {
  const exists = (rel: string) => {
    try {
      return fs.statSync(path.join(WEB_ROOT, rel)).isFile();
    } catch {
      return false;
    }
  };
  if (rawPath === '/favicon.ico' && !exists('favicon.ico')) {
    await respond(responseStream, 204, { 'cache-control': 'public, max-age=86400' }, '');
    return;
  }
  const rel = resolveWebPath(WEB_ROOT, rawPath, exists);
  if (!rel) {
    await json(responseStream, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    return;
  }
  let data = webCache.get(rel);
  if (!data) {
    data = fs.readFileSync(path.join(WEB_ROOT, rel));
    webCache.set(rel, data);
  }
  await respond(
    responseStream,
    200,
    { 'content-type': contentTypeFor(rel), 'cache-control': cacheControlFor(rel) },
    method === 'HEAD' ? '' : data,
  );
}

export const handler = awslambda.streamifyResponse(async (event, responseStream, context) => {
  // Not an HTTP invocation (no Function URL requestContext): this is the EventBridge schedule
  // (or a manual `aws lambda invoke`). Seed if needed, release expired leases, finish.
  if (!event.requestContext?.http && !event.httpMethod && !event.rawPath) {
    try {
      await ensureSeeded();
      lastSweepAt = Date.now();
      const res = await service.sweep();
      console.log(`[lambda] scheduled sweep released ${res.released.length} claim(s)`);
      responseStream.end(JSON.stringify({ ok: true, released: res.released.length }));
    } catch (err) {
      console.error('[lambda] scheduled sweep failed', err);
      responseStream.end(JSON.stringify({ ok: false }));
    }
    return;
  }

  const method = (event.requestContext?.http?.method ?? event.httpMethod ?? 'GET').toUpperCase();
  const rawPath = event.rawPath ?? event.requestContext?.http?.path ?? '/';

  let query: URLSearchParams;
  if (event.rawQueryString !== undefined) query = new URLSearchParams(event.rawQueryString);
  else query = new URLSearchParams(event.queryStringParameters ?? ({} as Record<string, string>));

  if (method === 'GET' && rawPath === '/api/events') {
    await ensureSeeded();
    const token = query.get('token') ?? undefined;
    const user = token ? await service.actorForToken(token) : undefined;
    if (!user) {
      await json(responseStream, 401, { ok: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' } });
      return;
    }
    await streamEvents(responseStream, context);
    return;
  }

  if (rawPath.startsWith('/api/')) {
    let body: any = undefined;
    if (event.body) {
      const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        await json(responseStream, 400, { ok: false, error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
        return;
      }
    }
    try {
      await ensureSeeded();
      await sweepIfDue();
      const out = await handleApi(service, {
        method,
        path: rawPath,
        query,
        headers: event.headers ?? {},
        body,
      });
      await json(responseStream, out.status, out.body);
    } catch (err) {
      const { status, body: payload } = errorPayload(err);
      await json(responseStream, status, payload);
    }
    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    try {
      await serveWeb(responseStream, rawPath, method);
    } catch (err) {
      console.error('[lambda] static file error', err);
      await json(responseStream, 500, { ok: false, error: { code: 'INTERNAL', message: 'Could not load the app' } });
    }
    return;
  }

  await json(responseStream, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: `No route for ${method} ${rawPath}` } });
});
