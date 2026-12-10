import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const page = (name: string) => fileURLToPath(new URL(`./web/${name}`, import.meta.url));

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    // The server reads the manifest to tell the sign-in page's files from the rest.
    manifest: true,
    rolldownOptions: { input: { index: page('index.html'), signin: page('signin.html') } },
  },
  worker: { format: 'es' },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:7860', '/auth': 'http://localhost:7860' },
  },
});
