<script lang="ts">
  // The Library (W4-06): what the account's marketplaces offer, with search, the publisher's
  // tier, install counts and deprecated entries hidden. The official marketplace is offered
  // once; nothing is contacted until the user adds it (D5, C12).
  import Search from '@lucide/svelte/icons/search';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { countLabel, OFFICIAL_NAME, OFFICIAL_SOURCE, searchCatalog, TIER_KEY } from '$lib/library/model';
  import { library } from '$lib/stores';
  import ListsBar from './ListsBar.svelte';

  let { locked }: { locked: boolean } = $props();
  const t = i18n.t;

  let rows = $derived(
    library.lists ? searchCatalog(library.lists.available, library.query, library.showDeprecated) : [],
  );
  let hidden = $derived(library.lists?.available.some((e) => e.deprecated) ?? false);
  const tierOf = (market: string) =>
    library.lists?.marketplaces.find((m) => m.name === market)?.tier ?? 'thirdParty';
  let offer = $derived(
    !locked &&
      library.opened?.officialOffer === true &&
      !library.lists?.marketplaces.some((m) => m.name === OFFICIAL_NAME),
  );
</script>

{#if offer}
  <div class="mb-3 flex items-center gap-3 rounded-md border border-line px-3 py-2" data-official-offer>
    <div class="min-w-0 flex-1">
      <p class="text-label font-medium text-fg">{t('library.offer.title')}</p>
      <p class="text-caption leading-4.5 text-muted">
        {t('library.offer.body', { source: OFFICIAL_SOURCE })}
      </p>
    </div>
    <Button variant="ghost" size="sm" onclick={() => void library.dismissOfficial()} data-offer-later>
      {t('library.offer.later')}
    </Button>
    <Button
      variant="outline"
      size="sm"
      onclick={() => void library.plan({ kind: 'marketplaceAdd', source: OFFICIAL_SOURCE }, null)}
      data-offer-add
    >
      {t('library.offer.add')}
    </Button>
  </div>
{/if}

<ListsBar>
  {#if library.lists}
    <label
      class="flex h-7 w-56 items-center gap-1.5 rounded-sm border border-line-strong surface-card px-2 focus-within:border-fg"
    >
      <Search class="size-3.5 shrink-0 text-muted" />
      <input
        class="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-faint"
        placeholder={t('library.search')}
        aria-label={t('library.search')}
        spellcheck="false"
        bind:value={library.query}
      />
    </label>
    {#if hidden}
      <label class="flex items-center gap-1.5 text-caption whitespace-nowrap text-nav">
        <input type="checkbox" class="size-3.5" bind:checked={library.showDeprecated} data-show-deprecated />
        {t('library.showDeprecated')}
      </label>
    {/if}
  {/if}
</ListsBar>

{#if library.lists}
  {#if rows.length === 0}
    <p class="py-2 text-label text-muted">
      {library.lists.marketplaces.length === 0 ? t('library.noMarketplaces') : t('library.none')}
    </p>
  {:else}
    <ul
      class="divide-y divide-line overflow-hidden rounded-md border border-line"
      aria-label={t('library.tab.library')}
    >
      {#each rows as entry (entry.pluginId)}
        <li class="flex items-center gap-3 py-1.5 pr-2 pl-3" data-catalog-row={entry.pluginId}>
          <div class="min-w-0 flex-1">
            <p class="flex items-baseline gap-1.5 text-label">
              <span class="truncate font-medium text-fg">{entry.name}</span>
              {#if entry.version}<span class="shrink-0 text-caption text-faint">{entry.version}</span>{/if}
              <span class="truncate text-caption text-muted">{entry.marketplace}</span>
              <span
                class="shrink-0 rounded-full border border-line px-1.5 text-caption leading-4 text-muted"
                data-tier={tierOf(entry.marketplace)}
              >
                {t(TIER_KEY[tierOf(entry.marketplace)])}
              </span>
              {#if entry.deprecated}
                <span class="shrink-0 text-caption text-attention">{t('library.deprecated')}</span>
              {/if}
            </p>
            <p class="flex items-center gap-1.5 text-caption leading-4.5 text-muted">
              {#if entry.sourceKind === 'command'}
                <span class="flex shrink-0 items-center gap-1 text-attention">
                  <SquareTerminal class="size-3" />{t('library.runsCommand')}
                </span>
              {/if}
              <span class="truncate" title={entry.description}>{entry.description ?? ''}</span>
            </p>
          </div>
          {#if entry.installCount !== null}
            <span class="shrink-0 text-caption text-faint tabular-nums">
              {t('library.installs', { count: countLabel(entry.installCount) })}
            </span>
          {/if}
          {#if !locked}
            <Button
              variant="outline"
              size="sm"
              class="h-6 px-2 text-caption"
              aria-label={t('library.installName', { name: entry.name })}
              onclick={() =>
                void library.plan({ kind: 'install', id: entry.pluginId, scope: 'user', acceptSha256: null })}
              data-install={entry.pluginId}
            >
              {t('library.install')}
            </Button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
{/if}
