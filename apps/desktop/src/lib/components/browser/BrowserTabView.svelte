<script lang="ts">
  // A `browser` tab: the bar, then what takes its own height
  // under it (Find, one question or note, downloads), then the slot the engine's window is put over.
  // The page is never part of this document: it has its own window and its own processes.
  // While the app shows a dialog over the slot, a picture of the page stands in; menus and popovers are
  // seen through holes in the page (lib/browser/pane.svelte.ts).
  import { tick, untrack } from 'svelte';
  import { appMenuShown, escInView, overPage, paneHasKeys, paneKey } from '$lib/browser/model';
  import { modalOpen } from '$lib/keys/modal';
  import { overlays } from '@monolith/design-system/overlays';
  import { browser, browserPane, layout, ui } from '$lib/stores';
  import type { TabViewProps } from '../shell/registry';
  import AskStrip from './AskStrip.svelte';
  import BrowserBar from './BrowserBar.svelte';
  import DownloadStrip from './DownloadStrip.svelte';
  import FindStrip from './FindStrip.svelte';
  import NoteStrip from './NoteStrip.svelte';
  import PageState from './PageState.svelte';

  let { tab, visible }: TabViewProps = $props();

  $effect(() => {
    if (visible) browser.show(tab);
  });

  let page = $derived(browser.page(tab.id));
  let info = $derived(page?.info ?? null);
  /** The page itself shows; otherwise the pane's own words do (the engine's error page is off). */
  let live = $derived(!!page && page.tab !== null && !info?.error && !info?.crashed);
  /** One question at a time, the oldest first. */
  let prompt = $derived(page ? (browser.asked(page)[0] ?? null) : null);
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
    if (!visible || event.defaultPrevented || !page) return;
    const fromPage = browser.pageKeys.has(event);
    // A dialog over the page, and the terminal under it, keep their keys.
    if (!fromPage && (modalOpen() || ui.terminalFocused)) return;
    // Beside a chat the keys belong to the column that has the focus.
    if (!paneHasKeys(layout.beside, fromPage)) return;
    if (event.key === 'Escape') {
      // Esc in the view stops a page that loads; it is never the chat's, nor a control's elsewhere.
      if (!fromPage && info?.loading && escInView(tab.id)) {
        event.preventDefault();
        event.stopPropagation();
        void browser.history(page.id, 'stop');
      }
      return;
    }
    const key = paneKey(event);
    if (!key) return;
    event.preventDefault();
    if (key === 'address') void focusAddress();
    else if (key === 'newTab') browser.newTab();
    else if (key === 'devTools') void browser.devTools(page.id);
    else if (key === 'find') findInPage(page.id);
    else if (key === 'findNext') browser.findStep(page.id, 1);
    else if (key === 'findPrevious') browser.findStep(page.id, -1);
    else if (key === 'zoomIn') void browser.zoom(page.id, 'in');
    else if (key === 'zoomOut') void browser.zoom(page.id, 'out');
    else if (key === 'zoomReset') void browser.zoom(page.id, 'reset');
    else void browser.history(page.id, key);
  }

  /** Opens the Find strip, or goes back to it: its text is selected. */
  function findInPage(id: string): void {
    browser.openFind(id);
    void Promise.all([browser.takeFocus(), tick()]).then(() => {
      const input = document.querySelector<HTMLInputElement>(
        `[data-browser-view="${tab.id}"] [data-browser-find-text]`,
      );
      input?.focus();
      input?.select();
    });
  }

  /**
   * The app's own webview shows no menu of its own in the browser's view, nor over the page's place
   * (a menu, a dialog or a picture of the page there): its Inspect would be the app's inspector,
   * never the page's. The page's own menu is the engine's, in the page's window.
   */
  function oncontextmenu(event: MouseEvent): void {
    if (!visible || event.defaultPrevented || !slot) return;
    const target = event.target instanceof Node ? event.target : null;
    const inView = target !== null && !!slot.closest('[data-browser-view]')?.contains(target);
    if (!inView && !overPage(slot.getBoundingClientRect(), event.clientX, event.clientY)) return;
    if (!appMenuShown(event.target, import.meta.env.DEV)) event.preventDefault();
  }

  /** Ctrl+L: a menu or popover that holds the focus lets it go first. */
  async function focusAddress(): Promise<void> {
    overlays.closeFloating();
    await tick();
    const input = document.querySelector<HTMLInputElement>(
      `[data-browser-view="${tab.id}"] [data-browser-address]`,
    );
    input?.focus();
    input?.select();
  }
</script>

<svelte:window {onkeydown} {oncontextmenu} />

<div class="flex h-full min-h-0 flex-col surface-ground" data-browser-view={tab.id}>
  {#if page}
    <BrowserBar {page} {visible} />
    {#if page.find}<FindStrip {page} find={page.find} />{/if}
    {#if prompt}
      {#key prompt.id}<AskStrip {prompt} />{/key}
    {:else if page.note}
      <NoteStrip {page} note={page.note} />
    {/if}
    {#each browser.shownDownloads as download (download.id)}
      <DownloadStrip {download} />
    {/each}
  {/if}
  <!-- The slot paints the ground: the stair of a hole's rounded corner shows nothing else. It stands a
       pixel in from the island's sides and foot, where the island's ring is drawn (on its `::after`
       under glass, its outline under forced colours): the page's window, put over the slot's box,
       would cover it. -->
  <div
    bind:this={slot}
    class="relative mx-px mb-px min-h-0 flex-1 overflow-hidden surface-ground"
    data-browser-slot
  >
    {#if page && !live}
      <PageState {page} />
    {:else if browserPane.frozen && browserPane.frozenSize}
      <!-- In its own proportions from the top left: where WebKit docks the page's inspector, the
           picture is of the narrower page alone. -->
      <img
        src={browserPane.frozen}
        alt=""
        class="absolute top-0 left-0 max-w-none object-contain object-left-top"
        style:width="{browserPane.frozenSize.width}px"
        style:height="{browserPane.frozenSize.height}px"
        draggable="false"
        data-browser-frozen
      />
    {/if}
  </div>
</div>
