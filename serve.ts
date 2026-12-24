// serve.ts — serveStatic: a tiny static server for game/ (Node 22, standard library only).
// Usage: node serve.ts [--port 8080]

import { createServer, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
};

const plain = (res: ServerResponse, code: number, text: string) => res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }).end(text);

export function serveStatic(root: string, port: number) {
  const base = resolve(root);
  const server = createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { plain(res, 405, 'method not allowed'); return; }
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
      if (rel === '' || rel.endsWith(sep)) rel = join(rel, 'index.html');
      const file = resolve(base, rel);
      if (file !== base && !file.startsWith(base + sep)) { plain(res, 403, 'forbidden'); return; }
      const info = await stat(file);
      if (!info.isFile()) { plain(res, 404, 'not found'); return; }
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': body.length, 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      plain(res, 404, 'not found');
    }
  });
  return new Promise<{ port: number; close: () => void }>((done) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      done({ port: typeof addr === 'object' && addr ? addr.port : port, close: () => server.close() });
    });
  });
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const at = process.argv.indexOf('--port');
  const port = at > 0 ? Number(process.argv[at + 1]) : 8080;
  const gameDir = join(fileURLToPath(new URL('.', import.meta.url)), 'game');
  const srv = await serveStatic(gameDir, port);
  console.log(`serving game/ on http://127.0.0.1:${srv.port}/`);
}
