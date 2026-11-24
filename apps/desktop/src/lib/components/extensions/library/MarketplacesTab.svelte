<script lang="ts">
  // The account's marketplaces (W4-06): source, publisher's tier, auto-update and where that
  // comes from; add (a source the user types), update and remove, each a dialog.
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { TIER_KEY } from '$lib/library/model';
  import { library } from '$lib/stores';
  import IconButton from '../../IconButton.svelte';
  import ListsBar from './ListsBar.svelte';

  let { locked }: { locked: boolean } = $props();
  const t = i18n.t;
  let source = $state('');

  function add(): void {
    const value = source.trim();
    if (value) void library.plan({ kind: 'marketplaceAdd', source: value }, null);
  }
</script>

<ListsBar />

{#if !locked}
  <form
    class="mb-3 flex items-center gap-2"
    onsubmit={(e) => {
      e.preventDefault();
      add();
    }}
  >
    <input
      class="h-7 min-w-0 flex-1 rounded-md border border-border-strong bg-input px-2 text-[12.5px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50"
      placeholder={t('library.market.source')}
      aria-label={t('library.market.addTitle')}
      spellcheck="false"
      autocomplete="off"
      maxlength="500"
      bind:value={source}
      data-market-source
    />
    <Button type="submit" variant="outline" size="sm" disabled={!source.trim()} data-market-add>
      {t('library.market.add')}
    </Button>
  </form>
{/if}

{#if library.lists}
  {#if library.lists.marketplaces.length === 0}
    <p class="py-2 text-[12.5px] text-muted-foreground">{t('library.market.none')}</p>
  {:else}
    <ul
      class="divide-y divide-border overflow-hidden rounded-lg border border-border"
      aria-label={t('library.tab.marketplaces')}
    >
      {#each library.lists.marketplaces as m (m.name)}
        {@const changed = library.changes.get(`@${m.name}`)}
        <li class="flex items-center gap-3 py-1.5 pr-1.5 pl-3" data-market-row={m.name}>
          <div class="min-w-0 flex-1">
            <p class="flex items-baseline gap-1.5 text-[12.5px]">
              <span class="truncate font-medium text-foreground">{m.name}</span>
              <span
                class="shrink-0 rounded-full border border-border px-1.5 text-[10.5px] leading-4 text-muted-foreground"
                data-tier={m.tier}
              >
                {t(TIER_KEY[m.tier])}
              </span>
              {#if changed}
                <span class="shrink-0 text-[11px] text-state-attention" data-changed>
                  {t(`library.change.${changed}`)}
                </span>
              {/if}
            </p>
            <p class="truncate text-[11.5px] leading-4.5 text-muted-foreground">
              {[m.location, m.gitRef].filter(Boolean).join(' @ ')}
            </p>
          </div>
          <span
            class="shrink-0 text-[11px] text-faint"
            title={t('library.market.autoHint')}
            data-auto-update={m.autoUpdate}
          >
            {t(m.autoUpdate ? 'library.market.autoOn' : 'library.market.autoOff')} ({t(
              m.autoUpdateFrom === 'settings' ? 'library.market.autoSettings' : 'library.market.autoDefault',
            )})
          </span>
          {#if !locked}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}
                  <IconButton {...props} label={t('library.market.actions', { name: m.name })}>
                    <Ellipsis />
                  </IconButton>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end" class="w-40">
                <DropdownMenu.Item
                  onSelect={() => void library.plan({ kind: 'marketplaceUpdate', name: m.name }, null)}
                >
                  {t('library.market.update')}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  variant="destructive"
                  onSelect={() => void library.plan({ kind: 'marketplaceRemove', name: m.name }, null)}
                >
                  {t('library.market.remove')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
{/if}
