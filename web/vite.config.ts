import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** The commit, from Vercel, Expo or git, for the version noted with each measurement. */
function commit(): string {
  const known = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.EAS_BUILD_GIT_COMMIT_HASH;
  if (known) return known.slice(0, 7);
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  define: { __VERSION__: JSON.stringify(`${new Date().toISOString().slice(0, 10)}.${commit()}`) },
  plugins: [viteSingleFile()],
  build: { target: 'es2020', assetsInlineLimit: 100000000 },
});
