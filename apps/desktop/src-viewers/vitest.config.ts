// The pages' tests take three's bundled libraries as the build does (scripts/vendor.mjs).

import { defineConfig } from 'vitest/config';
import { vendor } from './scripts/vendor.mjs';

export default defineConfig({
  plugins: [vendor()],
  test: {
    include: ['{pdf,html,model,shared,scripts}/**/*.test.ts'],
    environment: 'node',
    // three's loaders ship as ES modules that import each other by path: bundled like the page.
    server: { deps: { inline: [/node_modules[\\/].*three/u] } },
  },
});
