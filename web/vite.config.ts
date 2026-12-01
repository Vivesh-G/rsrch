import { defineConfig } from 'vite';
import solidPlugin from 'vite-plugin-solid';

export default defineConfig({
  plugins: [solidPlugin()],
  server: {
    port: Number(process.env.VITE_PORT) || 5174,
    proxy: {
      '/texlive-proxy': {
        target: 'https://texlive.corca.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/texlive-proxy/, ''),
      },
    },
  },
  preview: {
    port: Number(process.env.VITE_PORT) || 5174,
    proxy: {
      '/texlive-proxy': {
        target: 'https://texlive.corca.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/texlive-proxy/, ''),
      },
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          codemirror: [
            '@codemirror/autocomplete',
            '@codemirror/commands',
            '@codemirror/language',
            '@codemirror/legacy-modes/mode/stex',
            '@codemirror/lint',
            '@codemirror/state',
            '@codemirror/view',
          ],
          katex: ['katex'],
          storage: ['idb', 'minisearch', 'fflate'],
        },
      },
    },
  },
});
