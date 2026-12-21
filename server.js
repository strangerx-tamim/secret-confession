'use strict';
/* Local dev server only. On Vercel, public/ is static and api/ runs as functions. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const handler = require('./lib/handler');

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const pub = path.join(__dirname, 'public');

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') return handler(req, res);
  let file = path.join(pub, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(pub) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(pub, 'index.html');
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  /* The HTML shell must always revalidate so phones never mix a cached old
     shell with new assets (or vice versa). Versioned assets (?v=...) and
     fonts are immutable — a version bump changes the URL. */
  if (path.extname(file) === '.html') res.setHeader('Cache-Control', 'no-cache');
  else if (url.searchParams.has('v') || url.pathname.startsWith('/fonts/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  else if (path.extname(file) === '.svg') res.setHeader('Cache-Control', 'public, max-age=86400');
  else res.setHeader('Cache-Control', 'no-cache');
  fs.createReadStream(file).pipe(res);
});
const port = process.env.PORT || 4173;
server.listen(port, () => console.log('SECRET local dev at http://localhost:' + port + ' (db: ' + (process.env.DATABASE_URL ? 'postgres' : 'memory') + ')'));
