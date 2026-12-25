// Builds the page in ../web and puts it in the app as one string, so that the app never downloads it.
// The widgets ask the same server as the page, so its public address and key come along.
import { execSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';

const web = new URL('../../web/', import.meta.url);
execSync('npm run build', { cwd: web, stdio: 'inherit' });
const html = await readFile(new URL('dist/index.html', web), 'utf8');
const { SUPABASE_URL: server, SUPABASE_KEY: publicKey } = await import(new URL('src/config.ts', web));
await writeFile(new URL('../src/canvas.json', import.meta.url), JSON.stringify({ html, server, publicKey }));
