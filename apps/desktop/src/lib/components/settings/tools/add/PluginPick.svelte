<script lang="ts">
  // Add, Plugin (context-tools.md 2.8): the marketplaces' plugins, read when this kind was chosen, a
  // search over them, and a pick's plan with its publisher; a command the plugin's marketplace declares
  // is shown and asked once more. A marketplace is updated, removed or added from the menu beside its
  // select, each with its own plan.
  import {
    Button,
    CardList,
    EmptyState,
    ErrorState,
    IconButton,
    Input,
    ItemRow,
    LoadingState,
    Menu,
    SearchField,
    Select,
    SettingRow,
  } from '$lib/components/ui';
  import { Ellipsis } from '$lib/components/ui/icons';
  import { visibleLine } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { PluginAdd } from '$lib/tools/add.svelte';
  import { failureText } from '$lib/tools/errors';
  import Review from './Review.svelte';
  import ScopeSelect from './ScopeSelect.svelte';

  let { flow }: { flow: PluginAdd } = $props();
  const t = i18n.t;

  let adding = $state(false);
  let markets = $derived(flow.lists?.marketplaces ?? []);
  /** The marketplace a plan is of: the plugin's, or the one it updates or removes. */
  let market = $derived.by(() => {
    const change = flow.change;
    const name =
      change?.kind === 'install' ? change.entry.marketplace : change && 'name' in change ? change.name : null;
    return markets.find((m) => m.name === name) ?? null;
  });
  let installing = $derived(flow.change?.kind === 'install' ? flow.change.entry : null);
</script>

{#if flow.phase === 'loading' || flow.phase === 'idle'}
  <CardList density="settings"><LoadingState scale="row" text={t('tools.plugin.reading')} /></CardList>
{:else if flow.phase === 'failed'}
  <CardList density="settings" data-tools-plugins-error>
    <ErrorState
      scale="row"
      text={flow.error ? failureText(t, null, flow.error) : ''}
      actions={[{ label: t('ui.tryAgain'), onclick: () => void flow.load() }]}
    />
  </CardList>
{:else if flow.phase === 'list'}
  <div class="flex min-w-0 items-center gap-2" data-tools-plugin-find>
    <Select
      label={t('tools.plugin.marketplace')}
      value={flow.marketplace ?? ''}
      items={[
        { value: '', label: t('tools.plugin.all') },
        ...markets.map((m) => ({ value: m.name, label: visibleLine(m.name) })),
      ]}
      width={200}
      onchange={(v) => (flow.marketplace = v === '' ? null : v)}
    />
    <SearchField
      class="min-w-0 flex-1"
      value={flow.query}
      placeholder={t('tools.plugin.search')}
      oninput={(e) => (flow.query = e.currentTarget.value)}
      onclear={() => (flow.query = '')}
    />
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props })}
          <IconButton {...props} icon={Ellipsis} iconSize={15} label={t('tools.plugin.marketplaces')} />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content align="end" label={t('tools.plugin.marketplaces')}>
        {#if flow.marketplace}
          {@const name = flow.marketplace}
          <Menu.Item onselect={() => void flow.plan({ kind: 'marketplaceUpdate', name })}>
            {t('tools.menu.update')}
          </Menu.Item>
          <Menu.Item danger onselect={() => void flow.plan({ kind: 'marketplaceRemove', name })}>
            {t('tools.menu.remove')}
          </Menu.Item>
        {/if}
        <Menu.Item onselect={() => (adding = true)}>{t('tools.plugin.addMarketplace')}</Menu.Item>
      </Menu.Content>
    </Menu.Root>
  </div>
  {#if adding}
    <CardList density="settings" data-tools-add-marketplace>
      <SettingRow label={t('tools.plugin.addMarketplace')}>
        <Input
          size="sm"
          class="w-[250px]"
          mono
          autofocus
          spellcheck="false"
          value={flow.source}
          aria-label={t('tools.plugin.source')}
          placeholder={t('tools.plugin.source')}
          oninput={(e) => (flow.source = e.currentTarget.value)}
        />
        <Button
          size="sm"
          disabled={flow.source.trim() === ''}
          onclick={() => void flow.plan({ kind: 'marketplaceAdd', source: flow.source.trim() })}
        >
          {t('tools.plugin.add')}
        </Button>
      </SettingRow>
    </CardList>
  {/if}
  <CardList density="settings" data-tools-catalog>
    {#if markets.length === 0}
      <SettingRow label={t('tools.plugin.noMarketplaces')}>
        <Button size="sm" onclick={() => void flow.official()} data-tools-official>
          {t('tools.plugin.official')}
        </Button>
      </SettingRow>
    {:else if flow.found.length === 0}
      <EmptyState scale="row" text={t('tools.plugin.none')} />
    {:else}
      {#each flow.found as entry (entry.pluginId)}
        <ItemRow
          size="two"
          title={visibleLine(entry.name)}
          source={visibleLine(entry.marketplace)}
          detail={entry.description ? visibleLine(entry.description) : undefined}
          detailLines={2}
          onclick={() => void flow.plan({ kind: 'install', entry })}
          data-tools-plugin={entry.pluginId}
        />
      {/each}
    {/if}
  </CardList>
{:else}
  {#if flow.preview && flow.phase !== 'done'}
    <Review
      preview={flow.preview}
      shown={flow.phase === 'shown' ? (flow.outcome?.shownCommand ?? null) : null}
      marketplace={market}
      sourceKind={installing?.sourceKind ?? null}
    />
  {:else if flow.phase === 'planning'}
    <CardList density="settings"><LoadingState scale="row" text={t('tools.reading')} /></CardList>
  {/if}
  {#if installing && flow.phase !== 'shown' && flow.phase !== 'done'}
    <!-- Where it goes stays to be changed, also when its plan could not be made there. -->
    <CardList density="settings">
      <ScopeSelect
        value={flow.place}
        shared
        disabled={flow.phase === 'running' || flow.phase === 'planning'}
        onchange={(place) => void flow.replan(place)}
      />
    </CardList>
  {/if}
  {#if flow.phase === 'done'}
    <p role="status" data-tools-plugin-done>
      {flow.outcome?.alreadyInGoalState ? t('tools.plugin.already') : t('tools.plugin.done')}
    </p>
  {/if}
  {#if flow.error || (flow.outcome && !flow.outcome.ok && flow.phase !== 'shown')}
    <p class="text-error wrap-anywhere" role="alert">
      {flow.error ? failureText(t, null, flow.error) : flow.outcome?.message}
    </p>
  {/if}
{/if}
