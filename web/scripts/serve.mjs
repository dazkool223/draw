import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const lan = process.argv.includes('--lan');
const port = Number(process.env.PORT ?? 4173);
const host = lan ? '0.0.0.0' : '127.0.0.1';
const dist = new URL('../dist/', import.meta.url);
// Everything the build makes. Nothing else is served.
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon-180.png': ['icon-180.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
};

http
  .createServer(async (req, res) => {
    const found = files[req.url?.split('?')[0] ?? ''];
    if (!found) {
      res.writeHead(404).end('Not found');
      return;
    }
    try {
      const body = await readFile(fileURLToPath(new URL(found[0], dist)));
      res.writeHead(200, { 'content-type': found[1], 'cache-control': 'no-store' }).end(body);
    } catch {
      res.writeHead(500).end(`dist/${found[0]} missing: run npm run build`);
    }
  })
  .listen(port, host, () => {
    console.log(`Serving dist/index.html on port ${port}`);
    if (lan) {
      for (const list of Object.values(networkInterfaces()))
        for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) console.log(`  http://${i.address}:${port}/`);
      console.log('Phone must be on the same Wi-Fi. Windows Firewall may ask to allow Node.');
    }
    console.log('Ctrl+C to stop.');
  });
