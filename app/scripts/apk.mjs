// Builds the app on this computer into dist/doodly.apk, signed with the owner's key.
import { execFileSync, execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
const run = (command, cwd = app) => execSync(command, { cwd, env, stdio: 'inherit' });

run('npm run canvas');
run('npx expo prebuild --platform android --no-install --clean');
// The CMake that Android picks by itself cannot make the paths over 260 characters that this build has on Windows.
writeFileSync(join(app, 'android', 'local.properties'), `cmake.dir=${join(sdk, 'cmake', '3.31.6').replaceAll('\\', '/').replace(':', '\\:')}\n`);
// Only the two kinds of processor that phones have.
run(`${process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew'} assembleRelease --console=plain -PreactNativeArchitectures=arm64-v8a,armeabi-v7a`, join(app, 'android'));

const tools = join(sdk, 'build-tools', readdirSync(join(sdk, 'build-tools')).sort().at(-1));
const signer = (...args) => execFileSync('java', ['-jar', join(tools, 'lib', 'apksigner.jar'), ...args], { stdio: 'inherit' });
const out = join(app, 'dist', 'doodly.apk');
mkdirSync(join(app, 'dist'), { recursive: true });
rmSync(out, { force: true });
copyFileSync(join(app, 'android/app/build/outputs/apk/release/app-release.apk'), out);
// Gradle signs with a key everybody has. This replaces it.
signer('sign', '--ks', key, '--ks-type', 'PKCS12', '--ks-key-alias', 'doodly', '--ks-pass', `file:${password}`, out);
signer('verify', '--print-certs', out);
console.log(`\n${out}`);
