<script lang="ts">
  // The `@` list (docs/design/redesign/chat.md 2.11): files and folders of the chat's folder that
  // match the word after the `@`. A pick writes `@path` into the box; a folder's goes into it.
  import { PickList, type PickControl } from '$lib/components/ui';
  import { File, Folder } from '$lib/components/ui/icons';
  import { matchRanges } from '$lib/chat/composer';
  import type { MentionItem } from '$lib/chat/mentionSource';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    control,
    query,
    items,
    loading,
    failed,
    onpick,
    onretry,
  }: {
    control: PickControl;
    query: string;
    items: readonly MentionItem[];
    loading: boolean;
    /** Why the folder could not be read. */
    failed: string | null;
    onpick: (item: MentionItem) => void;
    onretry: () => void;
  } = $props();

  const t = i18n.t;

  /** The name, and the folder it is in. */
  function parts(item: MentionItem): { name: string; folder: string } {
    const path = item.path.replace(/\/$/u, '');
    const at = path.lastIndexOf('/');
    return { name: at < 0 ? path : path.slice(at + 1), folder: at < 0 ? '' : path.slice(0, at) };
  }
  let word = $derived(query.slice(query.lastIndexOf('/') + 1));
</script>

<PickList.Root label={t('composer.mention')} value={query} {control} data-mention-list>
  <PickList.List>
    {#if failed}
      <PickList.Failed text={failed} {onretry} />
    {:else}
      {#each items as item (item.path)}
        {@const p = parts(item)}
        <PickList.Item
          value={item.path}
          label={p.name}
          match={matchRanges(p.name, word)}
          path={p.folder || undefined}
          icon={item.isDir ? Folder : File}
          onselect={() => onpick(item)}
        />
      {/each}
      {#if loading && items.length === 0}
        <PickList.Loading />
      {:else}
        <PickList.Empty text={t('composer.mention.none')} />
      {/if}
    {/if}
  </PickList.List>
</PickList.Root>
