import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// While you work on the site, Vite serves the pages and passes everything else on to the
// server, which runs beside it on port 4000. On the live site there's only that server.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:4000',
      '/ws': { target: 'ws://localhost:4000', ws: true },
    },
  },
});
