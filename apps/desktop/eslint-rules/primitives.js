// Primitives only: what a component outside the design system
// (@monolith/design-system) must not do. eslint.config.js sets it for every component of the app but
// its gallery.

/** Typed IPC only through the generated bindings; repeated because flat config replaces a rule. */
export const NO_INVOKE = {
  name: '@tauri-apps/api/core',
  importNames: ['invoke'],
  message: 'Call the core through $lib/ipc/client (generated bindings).',
};

/**
 * The design system's modules a component may name (its package.json `exports`): the kit itself is
 * `@monolith/design-system`, its icons `…/icons`; these are the tokens' mirrors and the helpers.
 */
export const DESIGN_MODULES = [
  'icons',
  'utils',
  'sizes',
  'typography',
  'motion',
  'frost',
  'overlays',
  'theme',
  'identity',
  'palette',
  'days',
  'glyphNames',
  'scrollbars',
  'gate',
  'visibleText',
  'diffWords',
  'islands',
  'emoji',
  'words',
  'fonts',
];

/** @type {import('eslint').Linter.RulesRecord} */
export const PRIMITIVES_ONLY = {
  'svelte/no-restricted-html-elements': [
    'error',
    {
      elements: ['button', 'select', 'input', 'textarea', 'kbd', 'dialog', 'progress', 'meter', 'details'],
      message: 'Use a primitive from @monolith/design-system.',
    },
  ],
  'no-restricted-imports': [
    'error',
    {
      paths: [NO_INVOKE],
      patterns: [
        {
          group: ['bits-ui', '@lucide/svelte', '@lucide/svelte/*', 'tailwind-variants'],
          message: 'Only the design system (@monolith/design-system) imports this.',
        },
        {
          group: [
            '@monolith/design-system/*',
            ...DESIGN_MODULES.map((name) => `!@monolith/design-system/${name}`),
            '@monolith/design-system/icons/*',
          ],
          message: 'Import from @monolith/design-system (icons from @monolith/design-system/icons).',
        },
      ],
    },
  ],
  'monolith/ui-classes': 'error',
  // A warning while the places that cut text with `truncate` alone move to CutText.
  'monolith/cut-text': 'warn',
};
