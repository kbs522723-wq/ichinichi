const { once } = require('node:events');
const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { createServer } = require('node:http');
const { extname, resolve, sep } = require('node:path');

const root = resolve(__dirname, '..', 'dist');
const base = '/ichinichi/';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function respond(req, res) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  try {
    if (!pathname.startsWith(base)) throw new Error('Outside the Pages prefix');
    let file = resolve(root, '.' + sep + decodeURIComponent(pathname.slice(base.length)));
    if (file !== root && !file.startsWith(root + sep)) throw new Error('Outside dist');
    if (pathname.endsWith('/')) file = resolve(file, 'index.html');
    else if (!extname(file)) file += '.html';
    const metadata = await stat(file);
    if (!metadata.isFile()) throw new Error('Not a file');
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
}

async function startServer() {
  const server = createServer(respond);
  server.listen(4173, '127.0.0.1');
  await once(server, 'listening');
  return () => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

module.exports = startServer;

if (require.main === module) {
  startServer().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
