<script lang="ts">
  // The `/` list (docs/design/redesign/chat.md 2.11): the commands this chat knows, grouped by
  // where they come from, recently used ones first; the typed word's letters in bold. A pick only
  // writes the command into the box (C4). The box keeps the focus and hands the list its keys.
  import { PickList, type PickControl } from '$lib/components/ui';
  import { matchRanges, type SlashGroup, type SlashItem, type SlashMenuView } from '$lib/chat/composer';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  let {
    control,
    view,
    query,
    loading = false,
    onpick,
  }: {
    control: PickControl;
    view: SlashMenuView;
    /** The word after the `/`. */
    query: string;
    /** The chat's CLI has not said its commands yet. */
    loading?: boolean;
    onpick: (item: SlashItem) => void;
  } = $props();

  const t = i18n.t;

  const GROUP: Readonly<Record<SlashGroup, MessageKey>> = {
    recent: 'composer.slash.recent',
    custom: 'composer.slash.project',
    account: 'composer.slash.account',
    plugin: 'composer.slash.plugins',
    mcpPrompt: 'composer.slash.connectors',
    builtin: 'composer.slash.builtIn',
    other: 'composer.slash.builtIn',
  };

  /** One group per heading: the CLI's names it cannot place stand with the built-in ones. */
  let sections = $derived.by(() => {
    const out: { label: MessageKey; items: SlashItem[] }[] = [];
    for (const section of view.sections) {
      const label = GROUP[section.group];
      const same = out.find((s) => s.label === label);
      if (same) same.items.push(...section.items);
      else out.push({ label, items: [...section.items] });
    }
    return out;
  });

  /** Where a plugin's or a server's command comes from. */
  function source(item: SlashItem): string | null {
    if (item.origin === 'plugin') return item.prefix.replace(/:$/u, '') || null;
    if (item.origin === 'mcpPrompt') return item.prefix.replace(/^mcp__/u, '').replace(/__$/u, '') || null;
    return null;
  }
</script>

<PickList.Root label={t('composer.slash')} value={query} {control} data-slash-list>
  <PickList.List>
    {#each sections as section (section.label)}
      <PickList.Group label={t(section.label)}>
        {#each section.items as item (item.name)}
          {@const label = `/${item.name}`}
          {@const from = source(item)}
          <PickList.Item
            value={item.name}
            {label}
            match={matchRanges(label.slice(1), item.alias ? '' : query).map(
              ([a, b]) => [a + 1, b + 1] as const,
            )}
            hint={item.argumentHint ?? undefined}
            detail={item.alias
              ? t('composer.slash.alias', { alias: item.alias })
              : (item.description ?? undefined)}
            onselect={() => onpick(item)}
          >
            {#snippet right()}{#if from}<span data-slash-source>{from}</span>{/if}{/snippet}
          </PickList.Item>
        {/each}
      </PickList.Group>
    {/each}
    {#if view.more > 0}
      <p class="px-2.5 py-2 text-muted" data-slash-more>{t('composer.slash.more')}</p>
    {/if}
    {#if loading && view.matches.length === 0}
      <PickList.Loading />
    {:else}
      <PickList.Empty />
    {/if}
  </PickList.List>
</PickList.Root>
