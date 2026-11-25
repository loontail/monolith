<script lang="ts">
  // Settings as a modal dialog (docs/design/ui-v2.md 2.6, R9): five sections, each with
  // working controls; sections without any are hidden until they have some. The sections are
  // a registry (W2-00b): SETTINGS_SECTIONS in stores/ui.svelte.ts and their views in
  // ./settings/sections.ts.
  import X from '@lucide/svelte/icons/x';
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { library, ui } from '$lib/stores';
  import { SETTINGS_SECTIONS } from '$lib/stores/ui.svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import IconButton from './IconButton.svelte';
  import SectionHeading from './settings/SectionHeading.svelte';
  import { SETTINGS_SECTION_VIEWS } from './settings/sections';

  const t = i18n.t;

  let content: HTMLElement | null = $state(null);
  let view = $derived(SETTINGS_SECTION_VIEWS[ui.settings.section]);
</script>

<Dialog.Root bind:open={ui.settings.open}>
  <Dialog.Portal>
    <!-- The settings window comes and goes without motion, its scrim too. -->
    <!-- In the registry of what floats: the browser pane freezes under it. -->
    <DialogPrimitive.Overlay
      class="fixed inset-0 isolate z-dialog bg-scrim"
      data-overlay="sheet"
      {@attach overlay('sheet', 0)}
    />
    <DialogPrimitive.Content
      bind:ref={content}
      onOpenAutoFocus={(event) => {
        // Focus the dialog itself, not the first section button (no stray focus ring).
        event.preventDefault();
        content?.focus();
      }}
      class="fixed top-1/2 left-1/2 z-dialog flex h-[min(600px,calc(100vh-88px))] w-[min(880px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl border border-line-strong surface-ground text-fg shadow-window outline-none"
    >
      <nav
        aria-label={t('settings.sections')}
        class="flex w-52 shrink-0 flex-col gap-px border-r border-line surface-side p-2"
      >
        <DialogPrimitive.Title class="px-2 pt-2 pb-3 text-title text-fg">
          {t('settings.title')}
        </DialogPrimitive.Title>
        {#each SETTINGS_SECTIONS as section (section.id)}
          {@const Icon = SETTINGS_SECTION_VIEWS[section.id].icon}
          <button
            type="button"
            aria-current={ui.settings.section === section.id ? 'page' : undefined}
            class={cn(
              'flex h-8 items-center gap-2.5 rounded-sm px-2 text-left text-base text-nav transition-colors',
              ui.settings.section === section.id ? 'bg-selected text-fg' : 'hover:bg-hover hover:text-fg',
            )}
            onclick={() => (ui.settings.section = section.id)}
          >
            <Icon class="size-4 text-muted" />
            {t(section.label)}
          </button>
        {/each}
      </nav>

      <div class="relative min-w-0 flex-1 overflow-y-auto px-9 pt-8 pb-10">
        <DialogPrimitive.Close>
          {#snippet child({ props })}
            <IconButton {...props} label={t('settings.close')} class="absolute top-3 right-3">
              <X />
            </IconButton>
          {/snippet}
        </DialogPrimitive.Close>

        {#key ui.settings.section}
          <!-- An account's Extensions (W4-06) have a heading of their own. -->
          {#if view.heading && !(ui.settings.section === 'accounts' && library.profileId)}
            <SectionHeading
              title={t(view.heading.title)}
              body={view.heading.body ? t(view.heading.body) : undefined}
            />
          {/if}
          <view.component />
        {/key}
      </div>
    </DialogPrimitive.Content>
  </Dialog.Portal>
</Dialog.Root>
