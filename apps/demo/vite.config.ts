import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative paths, so the build works under /<repo>/ on GitHub Pages or at any other address
  base: './',
  publicDir: fileURLToPath(new URL('../web/public', import.meta.url)),
  define: { 'import.meta.env.VITE_STATIC_DEMO': JSON.stringify('true') },
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    // The whole API server ships in the page
    chunkSizeWarningLimit: 1500,
  },
});
