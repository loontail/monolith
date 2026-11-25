<script lang="ts">
  // A `browser` tab (W4-08b; docs/design/browser.md "UI"): the bar, what the page asks, and the
  // slot the engine's window is put over. The page is never part of this document: it has its
  // own window and its own processes (ADR 0023). While the app shows something over the slot,
  // a picture of the page stands in (lib/browser/pane.svelte.ts).
  import { untrack } from 'svelte';
  import { paneKey } from '$lib/browser/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { browser, browserPane, ui } from '$lib/stores';
  import type { TabViewProps } from '../shell/registry';
  import BrowserBar from './BrowserBar.svelte';
  import BrowserStrips from './BrowserStrips.svelte';
  import FindStrip from './FindStrip.svelte';
  import PageState from './PageState.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  $effect(() => {
    if (visible) browser.show(tab);
  });

  let page = $derived(browser.page(tab.id));
  let info = $derived(page?.info ?? null);
  /** The page itself shows; otherwise the pane's own words do (the engine's error page is off). */
  let live = $derived(!!page && page.tab !== null && !info?.error && !info?.crashed);
  let slot = $state<HTMLElement | null>(null);

  $effect(() => {
    if (!slot || !visible) return;
    const [at, shown, hold, ready] = [slot, page?.tab ?? null, !live, page?.ready === true];
    untrack(() => browserPane.attach(at, shown, hold, ready));
  });
  // The pane goes with its slot, at once.
  $effect(() => {
    const at = slot;
    if (at) return () => browserPane.detach(at);
  });

  function onkeydown(event: KeyboardEvent): void {
    if (!visible || event.defaultPrevented) return;
    // A dialog over the page, and the terminal under it, keep their keys.
    if (!browser.pageKeys.has(event) && (modalOpen() || ui.terminalFocused)) return;
    const key = paneKey(event);
    if (!key) return;
    event.preventDefault();
    if (key === 'address') focusAddress();
    else if (key === 'newTab') browser.newTab();
    else if (key === 'devTools') void browser.devTools(tab.id);
    else if (key === 'find') findInPage();
    else if (key === 'findNext') browser.findStep(tab.id, 1);
    else if (key === 'findPrevious') browser.findStep(tab.id, -1);
    else if (key === 'zoomIn') void browser.zoom(tab.id, 'in');
    else if (key === 'zoomOut') void browser.zoom(tab.id, 'out');
    else if (key === 'zoomReset') void browser.zoom(tab.id, 'reset');
    else void browser.history(tab.id, key);
  }

  function focusAddress(): void {
    const input = document.querySelector<HTMLInputElement>('[data-browser-address]');
    input?.focus();
    input?.select();
  }

  /** Opens the Find strip, which takes the focus, or goes back to it. */
  function findInPage(): void {
    browser.openFind(tab.id);
    const input = document.querySelector<HTMLInputElement>('[data-browser-find-text]');
    input?.focus();
    input?.select();
  }
</script>

<svelte:window {onkeydown} />

<div class="flex h-full min-h-0 flex-col surface-ground" data-browser-view={tab.id}>
  {#if page}
    <BrowserBar {page} />
    {#if page.find}<FindStrip {page} find={page.find} />{/if}
    <BrowserStrips {page} />
  {/if}
  <div bind:this={slot} class="relative min-h-0 flex-1 overflow-hidden" data-browser-slot>
    {#if page && !live}
      <PageState {page} />
    {:else if browserPane.frozen}
      <img
        src={browserPane.frozen}
        alt=""
        class="absolute inset-0 size-full object-fill object-left-top"
        draggable="false"
        data-browser-frozen
      />
    {:else if browserPane.covered}
      <p class="grid h-full place-items-center p-8 text-center text-label text-faint" role="status">
        {t('browser.state.covered')}
      </p>
    {/if}
  </div>
</div>
