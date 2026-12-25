// Local server: static files from dist/ plus the API function.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import handler from '../api/agent.js';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml' };
const port = process.env.PORT ?? 4173;
createServer(async (req, res) => {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/api/agent') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try { req.body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { req.body = {}; }
    return handler(req, res);
  }
  try {
    const file = normalize(join('dist', path === '/' ? 'index.html' : path));
    if (!file.startsWith('dist')) throw new Error('outside');
    const data = await readFile(file);
    res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
    res.end(data);
  } catch {
    res.status(404).end('Not found');
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
