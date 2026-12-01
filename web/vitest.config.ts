import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['development', 'browser'],
  },
  ssr: {
    resolve: {
      conditions: ['development', 'browser'],
    },
  },
  test: {
    environment: 'node',
    server: {
      deps: {
        inline: [/solid-js/],
      },
    },
  },
});
