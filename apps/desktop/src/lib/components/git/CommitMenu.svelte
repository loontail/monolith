<script lang="ts">
  // The menu of a commit, grouped as GitKraken's: going there (check it out, a worktree from it);
  // what it does for HEAD's branch (`CommitActs`: a branch here, Cherry-pick, Rebase onto it, Reset
  // to it, Revert); copying it and its page on the host; a tag here. A row that cannot apply stays,
  // off, saying why; what decides it is known when the menu opens, so no row changes under the
  // pointer. Filtering by its author or day is Find's (its Filters).
  import { untrack } from 'svelte';
  import { ContextMenu } from '$lib/components/ui';
  import {
    Copy,
    ExternalLink,
    FolderPlus,
    GitCommitHorizontal,
    Hash,
    Link2,
    Tag,
  } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitDialogs } from '$lib/git';
  import { commitFacts, nameAt } from '$lib/git/menuFacts';
  import { openWorktree } from '$lib/git/open';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi, rowAnchor } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import { copyText } from '$lib/workspace/external';
  import CommitActs from './CommitActs.svelte';

  let { projectId, repo, id }: { projectId: string; repo: RepoState; id: string } = $props();
  const t = i18n.t;

  let facts = $derived.by(() => {
    const at = id;
    return untrack(() => commitFacts(repo, at));
  });
  let rebaseBy = $derived.by(() => {
    const at = id;
    return untrack(() => nameAt(repo, at));
  });
  $effect(() => repo.readCommit(id));
  let head = $derived(repo.detail?.brief.head ?? null);
  let page = $derived(facts.page);
  let unpushed = $derived(facts.pushed === false ? t('git.why.notPushed') : undefined);

  const anchor = () => rowAnchor('gitRow', id);

  /** Under the row's middle; where the row is not on screen, at the start of the tool it hangs from. */
  function branchHere() {
    const at = anchor();
    const align = at?.dataset.gitRow === undefined ? 'start' : 'center';
    if (at) gitUi.toggleNewBranch({ repo, start: id, from: id.slice(0, 7), anchor: at, align });
  }

  function worktreeHere() {
    git.newWorktree({
      projectId,
      repoId: repo.id,
      start: id,
      oncreated: (made) => openWorktree(projectId, made),
    });
  }

  /** The whole message: read as the menu opened, or now. */
  async function copyMessage() {
    const view = repo.commitOf(id)?.view ?? (await repo.needCommit(id));
    const subject = view?.subject ?? repo.graph.commits[repo.graph.indexOf(id)]?.subject ?? '';
    void copyText(view && view.body !== '' ? `${subject}\n\n${view.body}` : subject);
  }
</script>

<ContextMenu.Item
  icon={GitCommitHorizontal}
  why={head?.kind !== 'branch' && head?.oid === id ? t('git.why.atCommit', { branch: 'HEAD' }) : undefined}
  onselect={() => repo.switchTo({ kind: 'commit', id })}
>
  {t('git.menu.checkOutCommit')}
</ContextMenu.Item>
<ContextMenu.Item icon={FolderPlus} onselect={worktreeHere}>
  {t('git.menu.worktreeFromCommit')}
</ContextMenu.Item>
<ContextMenu.Divider />
<CommitActs {repo} {id} {facts} {anchor} onbranch={branchHere} {rebaseBy} />
<ContextMenu.Divider />
<ContextMenu.Item icon={Hash} onselect={() => void copyText(id)}>{t('git.menu.copyHash')}</ContextMenu.Item>
<ContextMenu.Item icon={Copy} onselect={() => void copyMessage()}>
  {t('git.menu.copyMessage')}
</ContextMenu.Item>
{#if page}
  {@const url = page.url}
  {@const host = visibleText(page.host)}
  <ContextMenu.Item icon={Link2} why={unpushed} onselect={() => void copyText(url)}>
    {t('git.menu.copyLinkOn', { host })}
  </ContextMenu.Item>
  <ContextMenu.Item icon={ExternalLink} why={unpushed} onselect={() => links.request(url)}>
    {t('git.menu.openOn', { host })}
  </ContextMenu.Item>
{/if}
<ContextMenu.Divider />
<ContextMenu.Item icon={Tag} onselect={() => gitDialogs.open({ kind: 'tag', repo, commit: id })}>
  {t('git.menu.tagHere')}
</ContextMenu.Item>
