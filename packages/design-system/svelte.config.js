// The Svelte compiler's options for the package's own tools (svelte-check, the tests, Storybook);
// the app compiles these sources with its own config.
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/vite-plugin-svelte').SvelteConfig} */
export default {
  preprocess: vitePreprocess(),
};
