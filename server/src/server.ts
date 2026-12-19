import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlanketService, type ChangeEvent } from './service.js';
import { DynamoStore } from './store/dynamo.js';
import { AppError } from './domain/util.js';
import { WeatherService } from './domain/weather.js';
import { errorPayload, handleApi } from './http/router.js';
import { cacheControlFor, contentTypeFor, resolveWebPath } from './http/static.js';

const PORT = Number(process.env.PORT ?? 8787);
const USE_DYNAMO = process.env.STORE === 'dynamo';
const SWEEP_MS = Number(process.env.SWEEP_MS ?? 15_000);
const HERE = path.dirname(fileURLToPath(import.meta.url));
// `npm run build` emits the web app to app/dist; if it exists the Node server hosts it too,
// so `npm start` alone gives you the whole product on http://localhost:8787.
const WEB_ROOT = process.env.WEB_ROOT ?? path.resolve(HERE, '..', '..', 'app', 'dist');
const SERVE_STATIC = process.env.SERVE_STATIC !== '0' && fs.existsSync(path.join(WEB_ROOT, 'index.html'));

const sseClients = new Set<ServerResponse>();

function broadcast(e: ChangeEvent): void {
  const payload = `event: change\ndata: ${JSON.stringify(e)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

const service = new BlanketService({
  store: USE_DYNAMO ? new DynamoStore() : undefined,
  forecast: process.env.WEATHER === 'off' ? undefined : new WeatherService(),
  emit: broadcast,
});

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

function sendError(res: ServerResponse, err: unknown): void {
  const { status, body } = errorPayload(err);
  send(res, status, body);
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new AppError(413, 'TOO_LARGE', 'Request body too large');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'BAD_JSON', 'Request body is not valid JSON');
  }
}

function sseHandler(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'access-control-allow-origin': (req.headers.origin as string) ?? '*',
  });
  res.write(`event: hello\ndata: ${JSON.stringify({ type: 'hello', at: Date.now() })}\n\n`);
  sseClients.add(res);
  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      /* ignore */
    }
  }, 20_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
}

async function serveStatic(res: ServerResponse, pathname: string, method: string): Promise<void> {
  const exists = (rel: string) => {
    try {
      return fs.statSync(path.join(WEB_ROOT, rel)).isFile();
    } catch {
      return false;
    }
  };
  const rel = resolveWebPath(WEB_ROOT, pathname, exists);
  if (!rel) {
    send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    return;
  }
  const data = await fs.promises.readFile(path.join(WEB_ROOT, rel));
  res.writeHead(200, {
    'content-type': contentTypeFor(rel),
    'content-length': data.length,
    'cache-control': cacheControlFor(rel),
  });
  res.end(method === 'HEAD' ? undefined : data);
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;
  const method = req.method ?? 'GET';
  const origin = (req.headers.origin as string) ?? '*';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': origin,
      'access-control-allow-headers': 'content-type, authorization',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-max-age': '600',
    });
    res.end();
    return;
  }
  res.setHeader('access-control-allow-origin', origin);

  if (pathname === '/api/events' && method === 'GET') {
    // EventSource cannot send headers, so this one route carries the session token in the
    // query string. It is validated like any other bearer token; no token, no stream.
    const token = url.searchParams.get('token') ?? undefined;
    const user = token ? await service.actorForToken(token) : undefined;
    if (!user) {
      send(res, 401, { ok: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' } });
      return;
    }
    sseHandler(req, res);
    return;
  }

  if (pathname.startsWith('/api/')) {
    const body = method === 'POST' || method === 'PATCH' || method === 'PUT' ? await readJson(req) : undefined;
    const out = await handleApi(service, {
      method,
      path: pathname,
      query: url.searchParams,
      headers: req.headers,
      body,
    });
    send(res, out.status, out.body);
    return;
  }

  if (SERVE_STATIC && (method === 'GET' || method === 'HEAD')) {
    await serveStatic(res, pathname, method);
    return;
  }

  throw new AppError(404, 'NOT_FOUND', `No route for ${method} ${pathname}`);
}

const server = http.createServer((req, res) => {
  const started = Date.now();
  route(req, res)
    .catch((err) => {
      if (!res.headersSent) sendError(res, err);
      else res.end();
    })
    .finally(() => {
      if (process.env.LOG_REQUESTS !== '0') {
        const ms = Date.now() - started;
        console.log(`${req.method} ${req.url} -> ${res.statusCode} (${ms} ms)`);
      }
    });
});

async function main(): Promise<void> {
  try {
    await service.seedIfEmpty();
  } catch (err) {
    console.error('[api] could not seed store', err);
  }
  const sweeper = setInterval(async () => {
    try {
      await service.sweep();
    } catch (err) {
      console.error('[api] sweep failed', err);
    }
  }, SWEEP_MS);
  sweeper.unref?.();
  server.listen(PORT, () => {
    console.log(
      `[api] Blanket Run API on http://localhost:${PORT} (${service.localMode ? 'in-memory store' : 'DynamoDB store'}), sweep every ${SWEEP_MS / 1000}s` +
        (SERVE_STATIC ? `, serving built web app from ${WEB_ROOT}` : ''),
    );
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
