<script lang="ts">
  // DEV ONLY: every primitive of the design system in every variant and state, Dusk and Fog side by
  // side. Opened with `?gallery` in debug builds;
  // routes/+page.svelte drops it from production builds (scripts/check-dev-mocks.mjs proves it by
  // the marker below). `?gallery=<flags>` sets the look of the page as the dev mocks' flags do:
  // `theme:light` (what opens over the page), `text:small`, `text:large`.
  //
  // `data-measure` names what scripts/ui/sizes.mjs measures; what has the same `data-same` is equally
  // wide, and nothing runs out of what has `data-narrow`. `data-force` is the states
  // scripts/ui/design.mjs forces on an element (hover, active, focus-visible), or on what
  // `data-force-on` finds in it.
  import { Tooltip } from '@monolith/design-system';
  import { followGlass } from '$lib/glass';
  import { KEYS_ATTRIBUTE } from '$lib/keys/modality';
  import { readSetting } from '$lib/stores/settings.svelte';
  import {
    applyLook,
    DEFAULT_CODE_FONT,
    DEFAULT_TEXT_SIZE,
    DEFAULT_THEME,
  } from '@monolith/design-system/theme';
  import { SECTIONS } from './sections';

  const MARKER = 'monolith design gallery';

  const flags = (new URLSearchParams(window.location.search).get('gallery') ?? '').split(',');
  const flag = (name: string) => flags.find((f) => f.startsWith(`${name}:`))?.slice(name.length + 1) ?? null;

  $effect(() => {
    applyLook(
      document.documentElement,
      {
        theme: readSetting('ui.theme', flag('theme')) ?? DEFAULT_THEME,
        textSize: readSetting('ui.textSize', flag('text')) ?? DEFAULT_TEXT_SIZE,
        codeFont: DEFAULT_CODE_FONT,
      },
      true,
    );
  });

  // The glass as the window draws it (lib/glass.ts): always, but under forced colours.
  $effect(() => {
    const glass = followGlass(document.documentElement);
    return () => glass.stop();
  });

  // The states it shows are the keys': a forced focus shows the ring the keys would, until a press.
  $effect(() => document.documentElement.setAttribute(KEYS_ATTRIBUTE, ''));

  const HALVES = [
    { theme: 'dark', name: 'Dusk' },
    { theme: 'light', name: 'Fog' },
  ] as const;
</script>

<Tooltip.Provider>
  <main class="relative grid h-screen grid-cols-2 overflow-y-auto" aria-label={MARKER} data-gallery>
    {#each HALVES as half (half.theme)}
      <!-- Half a window under its last section: that one too can stand in the window's middle, its
           menus and dialogs opening under what opens them as they would mid-page. -->
      <div
        class="grid content-start gap-9 surface-ground px-8 pt-7 pb-[50vh] text-fg"
        data-theme={half.theme}
      >
        <h1 class="text-page">{half.name}</h1>
        {#each SECTIONS as section (section.name)}
          <section class="grid min-w-0 gap-4" aria-label="{half.name}: {section.name}">
            <h2 class="border-b border-line pb-1.5 text-title">{section.name}</h2>
            <section.component />
          </section>
        {/each}
      </div>
    {/each}
  </main>
</Tooltip.Provider>
