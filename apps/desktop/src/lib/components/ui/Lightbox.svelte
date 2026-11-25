<script lang="ts">
  // A picture over the dimmed app (docs/design/redesign/chat.md 2.8): as large as it is, at most 92 %
  // of the window, the pictures beside it by the arrows. Esc and a click outside close it. What can be
  // done with it is the caller's.
  import { Dialog } from 'bits-ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { giveBack, openers } from './focus';
  import IconButton from './IconButton.svelte';
  import { ChevronLeft, ChevronRight, ImageOff, X } from './icons';
  import Spinner from './Spinner.svelte';
  import type { LightboxProps } from './types';

  let { open, label, src, failed, onprev, onnext, onclose, actions }: LightboxProps = $props();

  const t = i18n.t;
  let content = $state<HTMLElement | null>(null);
  let back: HTMLElement[] = [];
  /** The address the browser could not show. */
  let broken = $state<string | null>(null);
  let why = $derived(failed ?? (src !== null && src === broken ? t('ui.lightbox.failed') : undefined));

  function keys(event: KeyboardEvent): void {
    const step = event.key === 'ArrowLeft' ? onprev : event.key === 'ArrowRight' ? onnext : undefined;
    if (!step) return;
    event.preventDefault();
    step();
  }
</script>

<Dialog.Root bind:open={() => open, () => undefined}>
  <Dialog.Portal>
    <Dialog.Overlay
      class="scrim fixed inset-0 z-dialog data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0"
      data-overlay="dialog"
      data-own-esc
      {@attach overlay('dialog', 0)}
    >
      <Dialog.Content
        bind:ref={content}
        preventScroll={false}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          back = openers();
          content?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          giveBack(content, back);
        }}
        onEscapeKeydown={(e) => {
          e.preventDefault();
          onclose();
        }}
        onInteractOutside={(e) => {
          e.preventDefault();
          onclose();
        }}
      >
        {#snippet child({ props })}
          <div
            {...props}
            role="dialog"
            aria-label={label}
            class="fixed inset-0 z-dialog outline-none"
            onkeydown={keys}
            tabindex="-1"
          >
            <Dialog.Title class="sr-only">{label}</Dialog.Title>
            <!-- A click beside the picture closes it; Esc does it for the keyboard. -->
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div
              class="grid h-full place-items-center"
              onclick={(e) => {
                if (e.target === e.currentTarget) onclose();
              }}
            >
              {#if why}
                <span
                  class="flex items-center gap-2.5 rounded-md border border-line-strong surface-card px-4 py-3 text-muted"
                  role="alert"
                >
                  <ImageOff size={17} class="shrink-0" />{why}
                </span>
              {:else if src}
                <img
                  {src}
                  alt={label}
                  draggable="false"
                  class="preview-checker block max-h-[92vh] max-w-[92vw] rounded-sm object-contain"
                  onerror={() => (broken = src)}
                />
              {:else}
                <span class="rounded-md surface-card p-4"><Spinner size={22} /></span>
              {/if}
            </div>
            <div
              class="absolute top-4 right-4 flex gap-1 rounded-md border border-line-strong surface-card p-1"
            >
              {@render actions?.()}
              <IconButton label={t('ui.close')} icon={X} onclick={onclose} data-safe />
            </div>
            {#if onprev}
              <span class="absolute top-1/2 left-4 -translate-y-1/2 rounded-md surface-card">
                <IconButton
                  variant="outline"
                  size="lg"
                  label={t('ui.lightbox.previous')}
                  icon={ChevronLeft}
                  onclick={onprev}
                />
              </span>
            {/if}
            {#if onnext}
              <span class="absolute top-1/2 right-4 -translate-y-1/2 rounded-md surface-card">
                <IconButton
                  variant="outline"
                  size="lg"
                  label={t('ui.lightbox.next')}
                  icon={ChevronRight}
                  onclick={onnext}
                />
              </span>
            {/if}
          </div>
        {/snippet}
      </Dialog.Content>
    </Dialog.Overlay>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.scrim) {
    background-color: color-mix(in srgb, black 80%, transparent);
  }
</style>
