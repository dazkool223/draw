import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const lan = process.argv.includes('--lan');
const port = Number(process.env.PORT ?? 4173);
const host = lan ? '0.0.0.0' : '127.0.0.1';
const file = fileURLToPath(new URL('../dist/index.html', import.meta.url));

http
  .createServer(async (req, res) => {
    if (req.url?.split('?')[0] !== '/') {
      res.writeHead(404).end('Not found');
      return;
    }
    try {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(await readFile(file));
    } catch {
      res.writeHead(500).end('dist/index.html missing: run npm run build');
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
