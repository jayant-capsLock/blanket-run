import path from 'node:path';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

/**
 * Resolve a request path to a file inside the built web app. Hashed assets are served as-is;
 * any other path falls back to index.html so the single-page app can handle its own routing.
 * Returns a path relative to `webRoot` ('' when nothing exists).
 */
export function resolveWebPath(webRoot: string, rawPath: string, exists: (rel: string) => boolean): string {
  let rel: string;
  try {
    rel = decodeURIComponent(rawPath);
  } catch {
    rel = '/';
  }
  rel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (rel === '') rel = 'index.html';
  // Never let a path escape the web root.
  const normalized = path.posix.normalize(rel);
  if (normalized.startsWith('..') || normalized.includes('\0')) return 'index.html';
  if (exists(normalized)) return normalized;
  // Missing assets should 404 rather than silently return HTML (avoids MIME errors confusing the console).
  if (normalized.startsWith('assets/')) return '';
  return 'index.html';
}

export function contentTypeFor(relPath: string): string {
  return MIME[path.posix.extname(relPath).toLowerCase()] ?? 'application/octet-stream';
}

export function cacheControlFor(relPath: string): string {
  if (relPath === 'index.html') return 'no-cache';
  if (relPath.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}
