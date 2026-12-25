// Builds the app on this computer into dist/doodly.apk, signed with the owner's key.
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('..', import.meta.url));
const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Android', 'Sdk');
// Outside the project, so that the key can never be committed.
const keys = join(homedir(), '.doodly');
const key = join(keys, 'doodly.p12');
const password = join(keys, 'password.txt');
for (const [path, what] of [[sdk, 'Android tools'], [key, 'signing key'], [password, "signing key's password"]])
  if (!existsSync(path)) throw new Error(`The ${what} should be in ${path}. See README.md.`);

const env = { ...process.env, ANDROID_HOME: sdk, EXPO_NO_TELEMETRY: '1', CI: '1', NODE_ENV: 'production' };
/** Makes `to` the same as `from`, apart from the folders left out. Robocopy's answers below 8 all mean that it worked. */
function mirror(from, to, without) {
  const done = spawnSync('robocopy', [join(from, '.'), join(to, '.'), '/MIR', '/MT:16', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', ...(without.length ? ['/XD', ...without.flatMap((d) => [join(from, d), join(to, d)])] : [])], { stdio: 'inherit' });
  if (done.error || done.status >= 8) throw done.error ?? new Error(`Copying ${from} to ${to} failed`);
}
const run = (command, cwd = app) => execSync(command, { cwd, env, stdio: 'inherit' });

run('npm run canvas');
// Windows allows no path over 260 characters, and the build makes long ones, so it runs in a copy with a short name.
let work = app;
if (process.platform === 'win32') {
  work = 'C:\\dly\\app\\';
  mirror(app, work, ['android', 'dist', '.expo']);
  mirror(join(app, '..', 'web', 'public'), 'C:\\dly\\web\\public', []);
}
run('npx expo prebuild --platform android --no-install --clean', work);
// Only the two kinds of processor that phones have.
run(`${process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew'} assembleRelease --console=plain -PreactNativeArchitectures=arm64-v8a,armeabi-v7a`, join(work, 'android'));

const tools = join(sdk, 'build-tools', readdirSync(join(sdk, 'build-tools')).sort().at(-1));
const signer = (...args) => execFileSync('java', ['-jar', join(tools, 'lib', 'apksigner.jar'), ...args], { stdio: 'inherit' });
const out = join(app, 'dist', 'doodly.apk');
mkdirSync(join(app, 'dist'), { recursive: true });
rmSync(out, { force: true });
copyFileSync(join(work, 'android/app/build/outputs/apk/release/app-release.apk'), out);
// Gradle signs with a key everybody has. This replaces it.
signer('sign', '--ks', key, '--ks-type', 'PKCS12', '--ks-key-alias', 'doodly', '--ks-pass', `file:${password}`, out);
signer('verify', '--print-certs', out);
console.log(`\n${out}`);
