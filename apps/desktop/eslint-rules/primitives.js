// Primitives only: what a component outside
// components/ui must not do. eslint.config.js sets it for every component but the primitives and
// their gallery.

/** Typed IPC only through the generated bindings; repeated because flat config replaces a rule. */
export const NO_INVOKE = {
  name: '@tauri-apps/api/core',
  importNames: ['invoke'],
  message: 'Call the core through $lib/ipc/client (generated bindings).',
};

/** @type {import('eslint').Linter.RulesRecord} */
export const PRIMITIVES_ONLY = {
  'svelte/no-restricted-html-elements': [
    'error',
    {
      elements: ['button', 'select', 'input', 'textarea', 'kbd', 'dialog', 'progress', 'meter', 'details'],
      message: 'Use a primitive from $lib/components/ui.',
    },
  ],
  'no-restricted-imports': [
    'error',
    {
      paths: [NO_INVOKE],
      patterns: [
        {
          group: ['bits-ui', '@lucide/svelte', '@lucide/svelte/*', 'tailwind-variants'],
          message: 'Only components/ui imports this.',
        },
        {
          group: ['$lib/components/ui/*', '!$lib/components/ui/icons', '$lib/components/ui/icons/*'],
          message: 'Import from $lib/components/ui (icons from $lib/components/ui/icons).',
        },
      ],
    },
  ],
  'monolith/ui-classes': 'error',
  // A warning while the places that cut text with `truncate` alone move to CutText.
  'monolith/cut-text': 'warn',
};
