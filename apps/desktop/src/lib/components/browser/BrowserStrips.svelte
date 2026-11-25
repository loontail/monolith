<script lang="ts">
  // The strips under the pane's bar (W4-08b): what the page asks, one at a time, and the user's
  // answers; which engine words go to; a refused address; downloads. They take their own height,
  // so they never lie over the page, and nothing here answers by itself. The page's words (a
  // dialog's text, a file's name) are quoted apart from Monolith's.
  import Camera from '@lucide/svelte/icons/camera';
  import Clipboard from '@lucide/svelte/icons/clipboard';
  import Download from '@lucide/svelte/icons/download';
  import Info from '@lucide/svelte/icons/info';
  import MapPin from '@lucide/svelte/icons/map-pin';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Mic from '@lucide/svelte/icons/mic';
  import Search from '@lucide/svelte/icons/search';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import type { Component, Snippet } from 'svelte';
  import { downloadShare, editable, ENGINES, errorKey, type Prompt } from '$lib/browser/model';
  import type { Answer } from '$lib/browser/port';
  import type { Page } from '$lib/browser/store.svelte';
  import { formatBytes } from '$lib/chat/composer';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SiteFeature } from '$lib/ipc/bindings';
  import { browser } from '$lib/stores';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  /** The bar shows the page's own address, so the words that wait are shown here. */
  let hasAddress = $derived(editable(page.info?.url ?? page.last) !== '');

  let asked = $derived(browser.asked(page));
  let prompt = $derived(asked[0] ?? null);
  let reply = $state('');
  let replyFor = $state<number | null>(null);
  $effect(() => {
    if (prompt && prompt.id !== replyFor) {
      replyFor = prompt.id;
      shownAt = performance.now();
      reply = prompt.ask.kind === 'dialog' ? prompt.ask.defaultText : '';
    }
  });

  const FEATURE_ICON: Readonly<Record<SiteFeature, Component<{ class?: string }>>> = {
    camera: Camera,
    microphone: Mic,
    location: MapPin,
    clipboardRead: Clipboard,
  };
  /** A strip that just appeared takes no yes: a page could put it under a click that was its own. */
  const SETTLE_MS = 500;
  let shownAt = 0;
  function answer(p: Prompt, a: Answer): void {
    const yes = a.kind === 'accept' || (a.kind === 'remember' && a.allow);
    if (yes && performance.now() - shownAt < SETTLE_MS) return;
    void browser.answer(p, a);
  }
</script>

{#snippet strip(Icon: Component<{ class?: string }>, attention: boolean, body: Snippet, actions: Snippet)}
  <div
    class="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-border bg-sidebar px-3 py-1.5 text-[12px]"
    role="group"
  >
    <Icon class={attention ? 'size-3.5 shrink-0 text-state-attention' : 'size-3.5 shrink-0 text-faint'} />
    <div class="min-w-[180px] flex-1 leading-5 text-body">{@render body()}</div>
    <div class="flex shrink-0 items-center gap-1.5">{@render actions()}</div>
  </div>
{/snippet}

{#if prompt}
  {@const p = prompt}
  {@const ask = p.ask}
  <div data-browser-prompt={ask.kind} class="contents">
    {#if ask.kind === 'feature'}
      {#snippet body()}
        <p>
          {t(`browser.ask.${ask.feature}`, { origin: ask.origin })}
          {#if asked.length > 1}<span class="text-faint">
              {t('browser.ask.more', { count: asked.length - 1 })}
            </span>{/if}
        </p>
      {/snippet}
      {#snippet actions()}
        <Button
          size="sm"
          variant="outline"
          onclick={() => answer(p, { kind: 'refuse' })}
          data-answer="refuse"
        >
          {t('browser.ask.block')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => answer(p, { kind: 'remember', allow: false })}
          data-answer="never"
        >
          {t('browser.ask.never')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onclick={() => answer(p, { kind: 'accept', text: null })}
          data-answer="once"
        >
          {t('browser.ask.once')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => answer(p, { kind: 'remember', allow: true })}
          data-answer="always"
        >
          {t('browser.ask.always')}
        </Button>
      {/snippet}
      {@render strip(FEATURE_ICON[ask.feature], true, body, actions)}
    {:else if ask.kind === 'dialog'}
      {#snippet body()}
        {#if ask.dialog === 'beforeUnload'}
          <p>{t('browser.dialog.leave')}</p>
        {:else}
          <p class="text-faint">
            {ask.host ? t('browser.dialog.says', { host: ask.host }) : t('browser.dialog.fileSays')}
          </p>
          <p class="max-h-24 overflow-y-auto break-words whitespace-pre-wrap select-text" data-page-words>
            {ask.message}
          </p>
          {#if ask.dialog === 'prompt'}
            <input
              bind:value={reply}
              class="mt-1 h-6 w-full max-w-md rounded-md border border-border-strong bg-input px-2 text-[12px] text-foreground outline-none focus:border-ring"
              aria-label={t('browser.dialog.input')}
              onkeydown={(e) => {
                if (e.key === 'Enter') answer(p, { kind: 'accept', text: reply });
              }}
            />
          {/if}
          <button
            type="button"
            class="mt-0.5 text-[11.5px] text-faint underline decoration-border-strong underline-offset-2 hover:text-foreground"
            onclick={() => answer(p, { kind: 'refuseAll' })}
            data-answer="refuseAll"
          >
            {t('browser.dialog.mute')}
          </button>
        {/if}
      {/snippet}
      {#snippet actions()}
        {#if ask.dialog !== 'alert'}
          <Button
            size="sm"
            variant="outline"
            onclick={() => answer(p, { kind: 'refuse' })}
            data-answer="refuse"
          >
            {ask.dialog === 'beforeUnload' ? t('browser.dialog.leaveNo') : t('browser.dialog.cancel')}
          </Button>
        {/if}
        <Button
          size="sm"
          onclick={() => answer(p, { kind: 'accept', text: ask.dialog === 'prompt' ? reply : null })}
          data-answer="accept"
        >
          {ask.dialog === 'beforeUnload' ? t('browser.dialog.leaveYes') : t('browser.dialog.ok')}
        </Button>
      {/snippet}
      {@render strip(MessageSquare, false, body, actions)}
    {:else}
      {#snippet body()}
        <p>
          {t('browser.download.ask', { file: ask.fileName })}
          <span class="text-faint">
            {#if ask.host}{t('browser.download.from', { host: ask.host })}{/if}
            {#if ask.size !== null}· {formatBytes(ask.size)}{/if}
          </span>
        </p>
        {#if ask.runs}
          <p class="text-state-attention" data-download-runs>{t('browser.download.runs')}</p>
        {/if}
        {#if browser.status?.downloadsFolder}
          <p class="truncate text-[11.5px] text-faint">
            {t('browser.download.to', { folder: browser.status.downloadsFolder })}
          </p>
        {/if}
      {/snippet}
      {#snippet actions()}
        <Button
          size="sm"
          variant="outline"
          onclick={() => answer(p, { kind: 'refuse' })}
          data-answer="refuse"
        >
          {t('browser.download.refuse')}
        </Button>
        <Button
          size="sm"
          variant={ask.runs ? 'outline' : 'default'}
          onclick={() => answer(p, { kind: 'accept', text: null })}
          data-answer="accept"
        >
          {t('browser.download.save')}
        </Button>
      {/snippet}
      {@render strip(ask.runs ? TriangleAlert : Download, ask.runs, body, actions)}
    {/if}
  </div>
{:else if page.note}
  {@const note = page.note}
  <div data-browser-note={note.code} class="contents">
    {#snippet body()}<p role="status">{t(errorKey(note.code))}</p>{/snippet}
    {#snippet actions()}
      <button
        type="button"
        class="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
        aria-label={t('common.dismiss')}
        onclick={() => browser.dismissNote(page.id)}
      >
        <X class="size-3.5" />
      </button>
    {/snippet}
    {@render strip(Info, false, body, actions)}
  </div>
{:else if browser.asksEngine(page)}
  <div data-browser-search={page.search} class="contents">
    {#snippet body()}
      <p class="flex min-w-0 items-baseline gap-2" role="status">
        {#if hasAddress}
          <span class="min-w-0 truncate text-foreground" data-search-words>
            {t('browser.search.words', { words: page.search ?? '' })}
          </span>
        {/if}
        <span class="shrink-0">{t('browser.search.with')}</span>
      </p>
    {/snippet}
    {#snippet actions()}
      {#each ENGINES as engine (engine.id)}
        <Button
          size="sm"
          variant="outline"
          onclick={() => void browser.searchWith(page.id, engine.id)}
          data-search-engine={engine.id}
        >
          {engine.label}
        </Button>
      {/each}
      <button
        type="button"
        class="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
        aria-label={t('common.dismiss')}
        onclick={() => browser.drop(page.id)}
      >
        <X class="size-3.5" />
      </button>
    {/snippet}
    {@render strip(Search, false, body, actions)}
  </div>
{/if}

{#each browser.shownDownloads as d (d.id)}
  {@const share = downloadShare(d)}
  <div
    class="relative flex h-8 shrink-0 items-center gap-2.5 border-b border-border px-3 text-[12px]"
    data-browser-download={d.state}
  >
    {#if d.state === 'running' && share !== null}
      <span
        class="absolute bottom-0 left-0 h-px bg-foreground transition-[width]"
        style:width="{Math.round(share * 100)}%"
        aria-hidden="true"
      ></span>
    {/if}
    <Download class="size-3.5 shrink-0 text-faint" />
    <span class="min-w-0 flex-1 truncate text-body" role="status">
      {t(`browser.download.${d.state}`, { file: d.fileName })}
      <span class="text-faint">
        {formatBytes(d.received ?? 0)}{#if d.state === 'running' && d.total}&nbsp;/ {formatBytes(
            d.total,
          )}{/if}
      </span>
    </span>
    {#if d.state === 'running'}
      <Button size="sm" variant="ghost" onclick={() => void browser.cancelDownload(d.id)}>
        {t('browser.download.cancel')}
      </Button>
    {:else}
      {#if d.state === 'done'}
        <Button size="sm" variant="ghost" onclick={() => void browser.showDownload(d.id)} data-download-show>
          {t('browser.download.show')}
        </Button>
      {/if}
      <button
        type="button"
        class="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
        aria-label={t('common.dismiss')}
        onclick={() => browser.dismissDownload(d.id)}
      >
        <X class="size-3.5" />
      </button>
    {/if}
  </div>
{/each}
