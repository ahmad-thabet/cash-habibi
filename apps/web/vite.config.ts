import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The version shown in Settings is the newest `## vX.Y.Z` heading in CHANGELOG.md, which the release gate already requires.
function appVersion(): string {
  try {
    const log = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');
    return /^## (v\d+\.\d+\.\d+\S*)/m.exec(log)?.[1] ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  plugins: [
    react(),
    tailwindcss(),
    {
      // The service worker is a static asset, so `define` never touches it: stamp its
      // cache name with the app version after the build, so every release is a new worker.
      name: 'stamp-service-worker',
      apply: 'build',
      writeBundle() {
        const p = new URL('./dist/sw.js', import.meta.url);
        writeFileSync(p, readFileSync(p, 'utf8').replace('__SW_BUILD__', appVersion()));
      },
    },
  ],
  server: { proxy: { '/api': 'http://localhost:3000', '/healthz': 'http://localhost:3000' } },
});
