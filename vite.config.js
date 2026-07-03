import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the built app works from any static path (GitHub Pages subdir, file server, etc.)
export default defineConfig({
  plugins: [react()],
  base: './',
});
