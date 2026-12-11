// The package's tests, as the app runs its own: most render to a string or touch no component;
// `*.dom.test.ts` mount components in a DOM, with Svelte's client build (the `browser` condition).
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte()],
  test: {
    // Each file in a worker of its own: a thread starts faster than a process.
    pool: 'threads',
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['{src,stories}/**/*.test.ts'],
          exclude: ['**/*.dom.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        resolve: { conditions: ['browser'] },
        test: { name: 'dom', include: ['{src,stories}/**/*.dom.test.ts'], environment: 'happy-dom' },
      },
    ],
  },
});
