<script lang="ts">
  // The menu of several commits: what applies to all of them. Squash a run of the branch's own line,
  // pick what HEAD has none of (oldest first), take back what it has all of (newest first), copy
  // their hashes.
  import { ContextMenu } from '@monolith/design-system';
  import { Cherry, FoldVertical, Hash, RotateCcw } from '@monolith/design-system/icons';
  import { gitDialogs } from '$lib/git';
  import { severalOf } from '$lib/git/picks';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { copyText } from '$lib/workspace/external';

  /** In the graph's order, newest first. */
  let { repo, ids }: { repo: RepoState; ids: readonly string[] } = $props();
  const t = i18n.t;

  let n = $derived(ids.length);
  let head = $derived(repo.detail?.brief.head ?? null);
  let free = $derived(repo.detail?.op === null);
  let facts = $derived(severalOf(repo.graph.commits, head?.oid ?? null, ids));
  let squashes = $derived(free && head?.kind === 'branch' && facts.run);
  let picks = $derived(free && facts.noneInHead && !facts.merges);
  let reverts = $derived(free && facts.allInHead && !facts.merges);
</script>

{#if squashes}
  <ContextMenu.Item
    icon={FoldVertical}
    onselect={() => gitDialogs.open({ kind: 'squash', repo, commits: [...ids] })}
  >
    {t('git.menu.squash', { n })}
  </ContextMenu.Item>
{/if}
{#if picks}
  <ContextMenu.Item
    icon={Cherry}
    onselect={() => void repo.act({ op: 'cherryPickMany', commits: [...ids].reverse() })}
  >
    {t('git.menu.pickMany', { n })}
  </ContextMenu.Item>
{/if}
{#if reverts}
  <ContextMenu.Item icon={RotateCcw} onselect={() => void repo.act({ op: 'revertMany', commits: [...ids] })}>
    {t('git.menu.revertMany', { n })}
  </ContextMenu.Item>
{/if}
{#if squashes || picks || reverts}<ContextMenu.Divider />{/if}
<ContextMenu.Item icon={Hash} onselect={() => void copyText(ids.join('\n'))}>
  {t('git.menu.copyHashes')}
</ContextMenu.Item>
