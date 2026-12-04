import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  build: { outDir: 'dist/web' },
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000') } },
});
