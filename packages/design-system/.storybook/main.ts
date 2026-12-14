// Storybook of the design system: the kit's stories (stories/foundations, stories/kit) and the app's
// own components shown over the app's dev mocks (stories/app). Svelte CSF (`*.stories.svelte`),
// built into the Svelte framework. Nothing is sent or fetched: no telemetry, no crash reports, no
// news of versions; the fonts are the app's own files.

import { fileURLToPath } from 'node:url';
import { defineMain } from '@storybook/svelte-vite/node';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';

const app = fileURLToPath(new URL('../../../apps/desktop/', import.meta.url));

export default defineMain({
  framework: { name: '@storybook/svelte-vite', options: {} },
  stories: ['../stories/**/*.stories.svelte'],
  // The app's own pictures: file-type icons and emoji, served where the app serves them.
  staticDirs: [`${app}static`],
  core: {
    disableTelemetry: true,
    enableCrashReports: false,
    disableWhatsNewNotifications: true,
    disableProjectJson: true,
  },
  async viteFinal(config) {
    const { mergeConfig } = await import('vite');
    // Svelte (with the package's svelte.config.js; the app's components too) compiles first: Svelte
    // CSF reads what it compiled. Tailwind as the app has it.
    config.plugins = [svelte(), tailwindcss(), ...(config.plugins ?? [])];
    return mergeConfig(config, {
      // The app's modules, as the app's own build names them, for the stories of its components.
      resolve: { alias: { $lib: `${app}src/lib` } },
      // The dev mocks and the gallery's helpers live behind `import.meta.env.DEV`: the static build
      // has them as the dev server has.
      define: { 'import.meta.env.DEV': 'true' },
      build: {
        // A font is a file, as in the app.
        assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined),
        // Storybook is a tool: its chunks are as big as they are.
        chunkSizeWarningLimit: 20_000,
      },
    });
  },
});
