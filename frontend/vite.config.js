import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The last step of a build: writes sw.js, which keeps the site on a fan's phone. It has to know the
// names of all the files, and a name for the release that changes whenever one of them does.
const serviceWorker = {
  name: 'service-worker',
  writeBundle({ dir }) {
    const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort();
    const hash = createHash('sha256');
    for (const file of paths) hash.update(readFileSync(file));
    const release = hash.digest('hex').slice(0, 12);
    // Browsers ask for index.html as '/'.
    const files = paths.map((file) => `/${path.relative(dir, file).replaceAll(path.sep, '/')}`.replace(/index\.html$/, ''));
    const source = readFileSync(new URL('src/sw.js', import.meta.url), 'utf8');
    writeFileSync(path.join(dir, 'sw.js'), source.replace('__BUILD__', JSON.stringify({ release, files })));
  },
};

// While you work on the site, Vite serves the pages and passes everything else on to the
// server, which runs beside it on port 4000. On the live site there's only that server.
export default defineConfig({
  plugins: [react(), serviceWorker],
  server: {
    proxy: {
      '/api': 'http://localhost:4000',
      '/ws': { target: 'ws://localhost:4000', ws: true },
    },
  },
});
