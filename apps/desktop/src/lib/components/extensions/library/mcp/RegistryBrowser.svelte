<script lang="ts">
  // MCP registries (W4-07; D5, C12): each is off until the user turns it on, and is asked only on
  // Search, More or "Ask again". Entries are untrusted text; their links open only after the app
  // showed the full address, and no icon is loaded.
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Search from '@lucide/svelte/icons/search';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { errorKey, firstOption, kindKey, reasonKey } from '$lib/library/mcpModel';
  import type { McpRegistry, RegistryEntry } from '$lib/library/mcpPort';
  import type { ProjectId } from '$lib/runtime/types';
  import { library, links } from '$lib/stores';
  import { cn } from '$lib/utils';
  import IconButton from '../../../IconButton.svelte';

  let { locked, openProject = null }: { locked: boolean; openProject?: ProjectId | null } = $props();
  const t = i18n.t;
  const mcp = library.mcp;
  let name = $state('');
  let url = $state('');
  const clock = (ms: number) =>
    new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const field =
    'h-7 rounded-sm border border-line-strong surface-card px-2 text-label text-fg outline-none placeholder:text-faint focus-visible:border-fg';
  let on = $derived((mcp.registries ?? []).filter((r) => r.on));
  let entries = $derived(mcp.entries);
  let last = $derived(mcp.pages.at(-1) ?? null);
  let skipped = $derived(mcp.pages.reduce((n, p) => n + p.skipped, 0));
  const host = (r: McpRegistry | null) => r?.url.split('://')[1]?.split('/')[0] ?? '';
  const note = (r: McpRegistry) =>
    t(
      r.id === 'official'
        ? 'mcp.registry.official'
        : r.id === 'github'
          ? 'mcp.registry.github'
          : 'mcp.registry.custom',
    );
  const kinds = (e: RegistryEntry) =>
    [
      ...new Set(e.options.map((o) => (kindKey(o.kind) ? t(kindKey(o.kind) ?? 'mcp.kind.npm') : o.kind))),
    ].join(', ');
  /** Why nothing of an entry can be installed here. */
  const why = (e: RegistryEntry) =>
    [...new Set(e.options.map((o) => t(reasonKey(o.reason))))].join(' ') || t(reasonKey(null));

  async function add(e: MouseEvent): Promise<void> {
    if (await mcp.addRegistry(name.trim(), url.trim(), e)) {
      name = '';
      url = '';
    }
  }
  const message = (code: string | null | undefined, text: string) => {
    const key = errorKey(code);
    return key ? t(key) : t('mcp.registry.failed', { message: text });
  };
</script>

<div data-mcp-browse>
  <div class="mb-2 flex items-center gap-2">
    <button
      type="button"
      class="-ml-1.5 flex h-7 items-center gap-0.5 rounded-sm px-1 text-label text-muted hover:bg-hover hover:text-fg"
      onclick={() => (mcp.view = 'servers')}
      data-mcp-back
    >
      <ChevronLeft class="size-3.5" />{t('mcp.back')}
    </button>
    <h3 class="text-base font-medium text-fg">{t('mcp.registry.title')}</h3>
  </div>
  <p class="mb-2 text-caption leading-4.5 text-muted">{t('mcp.registry.intro')}</p>

  {#if mcp.registryError}
    <p class="mb-2 text-label text-error" role="alert" data-mcp-registry-error={mcp.registryError.code}>
      {message(mcp.registryError.code, mcp.registryError.message)}
    </p>
  {/if}

  <ul class="mb-2 divide-y divide-line overflow-hidden rounded-md border border-line">
    {#each mcp.registries ?? [] as r (r.id)}
      <li class="flex items-center gap-3 py-1.5 pr-2 pl-3" data-mcp-registry={r.id}>
        <div class="min-w-0 flex-1">
          <p class="flex items-baseline gap-1.5 text-label">
            <span class="shrink-0 font-medium text-fg">{r.name}</span>
            <span class="truncate font-mono text-caption text-muted">{r.url}</span>
          </p>
          <p class="text-caption leading-4.5 text-muted">{note(r)}</p>
        </div>
        {#if r.custom}
          <IconButton
            label={t('mcp.registry.forget', { name: r.name })}
            onclick={(e: MouseEvent) => void mcp.forgetRegistry(r.id, e)}
          >
            <X />
          </IconButton>
        {/if}
        <button
          type="button"
          role="switch"
          aria-checked={r.on}
          aria-label={t('mcp.registry.switch', { name: r.name })}
          disabled={mcp.saving}
          class={cn(
            'flex h-4 w-7 shrink-0 items-center rounded-full border p-px transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50',
            r.on ? 'border-fg bg-fg' : 'border-line-strong bg-transparent',
          )}
          onclick={(e) => void mcp.setRegistry(r.id, !r.on, e)}
          data-mcp-registry-switch={r.id}
        >
          <span
            class={cn(
              'size-3 rounded-full transition-transform',
              r.on ? 'translate-x-3 surface-ground' : 'bg-muted',
            )}
          ></span>
        </button>
      </li>
    {/each}
  </ul>
  <details class="mb-3 text-label text-nav">
    <summary class="cursor-default text-caption text-muted">{t('mcp.registry.addTitle')}</summary>
    <div class="mt-1.5 flex items-center gap-2">
      <input
        class="{field} min-w-0 flex-1 font-mono"
        placeholder={t('mcp.registry.url')}
        aria-label={t('mcp.registry.url')}
        spellcheck="false"
        autocomplete="off"
        maxlength="500"
        bind:value={url}
        data-mcp-registry-url
      />
      <input
        class="{field} w-40"
        placeholder={t('mcp.registry.name')}
        aria-label={t('mcp.registry.name')}
        autocomplete="off"
        maxlength="60"
        bind:value={name}
      />
      <Button
        variant="outline"
        size="sm"
        disabled={!url.trim() || mcp.saving}
        onclick={(e) => void add(e)}
        data-mcp-registry-add
      >
        {t('mcp.registry.add')}
      </Button>
    </div>
  </details>

  {#if on.length === 0}
    <p class="py-1 text-label text-muted" data-mcp-all-off>{t('mcp.registry.allOff')}</p>
  {:else}
    <div class="mb-2 flex items-center gap-2">
      {#if on.length > 1}
        <select
          class="{field} max-w-44"
          aria-label={t('mcp.registry.pick')}
          value={mcp.registryId}
          onchange={(e) => mcp.pickRegistry(e.currentTarget.value)}
          data-mcp-registry-pick
        >
          {#each on as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
        </select>
      {/if}
      <form
        class="flex min-w-0 flex-1 items-center gap-2"
        onsubmit={(e) => {
          e.preventDefault();
          void mcp.search(e);
        }}
      >
        <label
          class="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-sm border border-line-strong surface-card px-2 focus-within:border-fg"
        >
          <Search class="size-3.5 shrink-0 text-muted" />
          <input
            class="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-faint"
            placeholder={t('mcp.registry.search')}
            aria-label={t('mcp.registry.search')}
            spellcheck="false"
            autocomplete="off"
            maxlength="200"
            bind:value={mcp.query}
            data-mcp-query
          />
        </label>
        <Button type="submit" variant="outline" size="sm" disabled={mcp.searching} data-mcp-search>
          {t('mcp.registry.searchButton')}
        </Button>
      </form>
    </div>

    {#if mcp.searching}
      <p class="flex items-center gap-2 text-label text-muted" aria-live="polite">
        <LoaderCircle class="size-3.5 animate-spin" />
        {t('mcp.registry.asking', { host: host(mcp.registry) })}
      </p>
    {/if}
    {#if mcp.searchError}
      <p class="text-label text-error" role="alert" data-mcp-search-error={mcp.searchError.code}>
        {message(mcp.searchError.code, mcp.searchError.message)}
      </p>
    {/if}

    {#if last}
      <div class="mb-1 flex items-center gap-2 text-caption text-faint">
        <span class="min-w-0 flex-1" data-mcp-as-of>
          {t('mcp.registry.asOf', { count: entries.length, time: clock(last.asOf) })}
          {#if last.cached}· {t('mcp.registry.cached')}{/if}
          {#if skipped > 0}· {t('mcp.registry.skipped', { count: skipped })}{/if}
        </span>
        <label class="flex shrink-0 items-center gap-1 text-nav">
          <input
            type="checkbox"
            class="size-3.5"
            bind:checked={mcp.showDeprecated}
            data-mcp-show-deprecated
          />
          {t('mcp.registry.showDeprecated')}
        </label>
        <button
          type="button"
          class="shrink-0 hover:text-fg"
          disabled={mcp.searching}
          onclick={(e) => void mcp.search(e, false, true)}
          data-mcp-refresh
        >
          {t('mcp.registry.refresh')}
        </button>
      </div>
      <p class="mb-2 flex items-start gap-1.5 text-caption leading-4.5 text-muted">
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-attention" />{t('mcp.registry.untrusted')}
      </p>
      {#if entries.length === 0}
        <p class="py-1 text-label text-muted">{t('mcp.registry.none')}</p>
      {:else}
        <ul class="divide-y divide-line overflow-hidden rounded-md border border-line">
          {#each entries as e (e.name)}
            {@const possible = firstOption(e) !== null}
            <li class="flex items-center gap-3 py-1.5 pr-2 pl-3" data-mcp-entry={e.name}>
              <div class="min-w-0 flex-1">
                <p class="flex items-baseline gap-1.5 text-label">
                  <span class="truncate font-medium text-fg">{e.title ?? e.name}</span>
                  <span class="shrink-0 text-caption text-faint">{e.version}</span>
                  <span class="truncate font-mono text-caption text-muted">{e.name}</span>
                  {#if e.status !== 'active'}
                    <span class="shrink-0 text-caption text-attention">
                      {t(e.status === 'deleted' ? 'mcp.entry.deleted' : 'mcp.entry.deprecated')}
                    </span>
                  {/if}
                </p>
                <p class="truncate text-caption leading-4.5 text-muted" title={e.description}>
                  {e.description ?? ''}
                </p>
                <p class="flex items-center gap-2 text-caption leading-4.5 text-faint">
                  <span class="truncate">{possible ? kinds(e) : why(e)}</span>
                  {#if e.repositoryUrl}
                    {@const href = e.repositoryUrl}
                    <button
                      type="button"
                      class="shrink-0 underline decoration-line-strong underline-offset-[3px] hover:text-fg"
                      title={href}
                      onclick={() => links.request(href)}
                    >
                      {t('mcp.entry.source')}
                    </button>
                  {/if}
                  {#if e.websiteUrl}
                    {@const href = e.websiteUrl}
                    <button
                      type="button"
                      class="shrink-0 underline decoration-line-strong underline-offset-[3px] hover:text-fg"
                      title={href}
                      onclick={() => links.request(href)}
                    >
                      {t('mcp.entry.website')}
                    </button>
                  {/if}
                </p>
              </div>
              {#if !possible}
                <span class="shrink-0 text-caption text-faint">{t('mcp.entry.notHere')}</span>
              {:else if !locked}
                <Button
                  variant="outline"
                  size="sm"
                  class="h-6 px-2 text-caption"
                  aria-label={t('mcp.entry.addName', { name: e.title ?? e.name })}
                  onclick={() => mcp.startAdd(e, openProject)}
                  data-mcp-entry-add={e.name}
                >
                  {t('mcp.entry.add')}
                </Button>
              {/if}
            </li>
          {/each}
        </ul>
        {#if last.nextCursor}
          <div class="mt-2">
            <Button
              variant="outline"
              size="sm"
              disabled={mcp.searching}
              onclick={(e) => void mcp.search(e, true)}
              data-mcp-more
            >
              {t('mcp.registry.more')}
            </Button>
          </div>
        {/if}
      {/if}
    {:else if !mcp.searching && !mcp.searchError}
      <p class="py-1 text-label text-muted">{t('mcp.registry.notAsked')}</p>
    {/if}
  {/if}
</div>
