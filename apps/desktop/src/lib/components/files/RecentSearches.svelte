<script lang="ts">
  // The searches of the project (files-editor.md 2.2): under the field, as wide, the last ones first.
  // Enter or a click takes the whole search back (text, switches, filters); Del forgets one; the last
  // row forgets them all. The field keeps the focus and hands the arrows over.
  import { PickList, PickControl, Popover } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { RecentSearch } from '$lib/workspace/find/history';

  interface Props {
    open: boolean;
    entries: readonly RecentSearch[];
    control: PickControl;
    anchor: HTMLElement | null;
    onpick: (entry: RecentSearch) => void;
    onclear: () => void;
  }

  let { open = $bindable(), entries, control, anchor, onpick, onclear }: Props = $props();
  const t = i18n.t;

  /** Rows shown at most. */
  const SHOWN = 8;

  /** What a search was narrowed by, in words. */
  function filters(e: RecentSearch): string {
    return [
      e.include,
      e.exclude ? t('find.recentNot', { globs: e.exclude }) : '',
      e.includeIgnored ? t('find.ignored') : '',
      e.openOnly ? t('find.openOnly') : '',
    ]
      .filter(Boolean)
      .join(', ');
  }

  const key = (i: number) => `recent:${i}`;
</script>

<Popover.Root bind:open>
  <Popover.Content label={t('find.recent')} width="anchor" initialFocus="none" {anchor}>
    <PickList.Root label={t('find.recent')} {control}>
      <PickList.List data-recent-searches>
        {#each entries.slice(0, SHOWN) as entry, i (key(i))}
          <PickList.Item
            value={key(i)}
            label={entry.query}
            mono
            path={filters(entry) || undefined}
            onselect={() => onpick(entry)}
          />
        {/each}
        <PickList.Item value="clear" label={t('find.clearRecent')} onselect={onclear} />
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
