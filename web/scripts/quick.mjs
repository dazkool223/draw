// Runs the tests that the current change can break, plus the core ones (@core), in one browser.
//   npm run test:quick                    what is not committed, or else the last commit
//   npm run test:quick -- --since master  everything since a branch or commit
//   npm run test:quick -- picture sync    these test files or parts of the page, whatever changed
// Add --both for the iPhone browser too, or --list to see what would run. `npm test` runs everything.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';

const web = fileURLToPath(new URL('..', import.meta.url));
const specs = readdirSync(`${web}/tests`).filter((f) => f.endsWith('.spec.ts')).map((f) => f.slice(0, -8));

// The page is one bundle, so nothing can work this out. A part that is not listed here, such as
// app.ts, is used everywhere and is left to the core tests. Add a line for each new part.
const TESTS = {
  absence: 'missed', arriving: 'live-lines', bake: 'draw erase live-lines', bridge: 'app picture', 'canvas-view': 'draw erase touch',
  clear: 'clear', clock: 'measure', document: 'draw erase save', editor: 'draw erase replay', follow: 'shared missed clear',
  'get-app': 'app', 'home-screen': 'home-screen', ids: 'save offline', ink: 'draw erase replay', invite: 'invite', 'line-message': 'live-lines',
  'line-sender': 'live-lines', 'live-lines': 'live-lines', live: 'shared live-lines', measure: 'measure', missed: 'missed', motion: 'sketchbook replay',
  net: 'save measure', outbox: 'offline', pace: 'replay live-lines', pal: 'sketchbook', peek: 'missed', people: 'invite manage', picture: 'picture',
  place: 'places', presence: 'places shared', release: 'app', replay: 'replay missed', screens: 'invite app home-screen', server: 'save',
  settings: 'measure app', shape: 'draw replay', sheet: 'sketchbook manage', stats: 'replay', style: 'sketchbook touch', sync: 'save offline',
  toolbar: 'draw erase sketchbook', undo: 'erase save',
};
// Where the two browsers really differ: touch, looks and the iPhone's Home Screen.
const BOTH = new Set(['canvas-view', 'home-screen', 'style', 'touch']);

const args = process.argv.slice(2);
const flag = (name) => args.includes(name) && !!args.splice(args.indexOf(name), 1);
const list = flag('--list');
let both = flag('--both');
const at = args.indexOf('--since');
const since = at >= 0 ? args.splice(at, 2)[1] : null;

const git = (...a) => execFileSync('git', a, { cwd: web, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
const changed = () => {
  if (since) return [...git('diff', '--name-only', '--relative', since), ...git('ls-files', '--others', '--exclude-standard')];
  const now = [...git('diff', '--name-only', '--relative', 'HEAD'), ...git('ls-files', '--others', '--exclude-standard')];
  return now.length ? now : git('diff', '--name-only', '--relative', 'HEAD~1', 'HEAD');
};
const names = args.length ? args : changed().flatMap((f) => /^(?:src|tests)\/([\w-]+)\.(?:spec\.)?(?:ts|css)$/.exec(f)?.[1] ?? []);
const wrong = args.filter((n) => !TESTS[n] && !specs.includes(n));
if (wrong.length) throw new Error(`Not a part of the page or a test file: ${wrong.join(', ')}`);

const run = new Set(names.flatMap((n) => [...(TESTS[n]?.split(' ') ?? []), ...(specs.includes(n) ? [n] : [])]));
run.delete('live');
both ||= names.some((n) => BOTH.has(n));
console.log(`Files: ${[...run].sort().join(', ') || 'none'}, and the core tests. ${both ? 'Both browsers' : 'Chromium only'}.`);
if (names.includes('fake-supabase') || names.includes('helpers')) console.log('The shared test helpers changed. Consider the whole suite before going live.');

const grep = ['@core', ...[...run].map((s) => `(^|[ /\\\\])${s}\\.spec\\.ts`)].join('|');
const cli = `${web}/node_modules/@playwright/test/cli.js`;
if (!existsSync(cli)) throw new Error('Run npm install first.');
const projects = both ? ['--project=chromium', '--project=webkit-iphone'] : ['--project=chromium'];
const workers = Math.max(2, Math.min(5, Math.floor(availableParallelism() / 2)));
const result = spawnSync(process.execPath, [cli, 'test', ...projects, `--workers=${workers}`, '--reporter=line', '--grep', grep, ...(list ? ['--list'] : [])], { cwd: web, stdio: 'inherit' });
process.exit(result.status ?? 1);
