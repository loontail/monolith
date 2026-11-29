<script lang="ts">
  // The menu of a row of the refs, or of a name at a commit of the graph (`at`: that commit; its
  // popovers hang at the graph's row, and the refs' keys are not said). What does not apply is left
  // out; a branch HEAD's branch can be fast-forwarded to offers that instead of Merge and Rebase.
  import { ContextMenu } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitDialogs } from '$lib/git';
  import { reaches } from '$lib/git/graph/reach';
  import { folderTarget, openPr, openWorktree, showInExplorer } from '$lib/git/open';
  import type { RefRow } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi, rowAnchor } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links, sessions, ui } from '$lib/stores';
  import { copyText } from '$lib/workspace/external';

  let { projectId, repo, row, at }: { projectId: string; repo: RepoState; row: RefRow; at?: string } =
    $props();
  const t = i18n.t;

  let head = $derived(repo.detail?.brief.head ?? null);
  let current = $derived(head?.kind === 'branch' ? head.branch : null);
  let branch = $derived(visibleText(current ?? ''));
  let free = $derived(repo.detail?.op === null);
  let remotes = $derived(repo.detail?.remotes ?? []);
  let pushTo = $derived(repo.detail?.push?.remote ?? remotes[0]?.name);
  /** The keys the refs' list has for a row; the graph has none of them. */
  const key = (keys: string) => (at === undefined ? keys : undefined);

  /** HEAD's branch is behind `oid` and can move there: a merge of it is a fast-forward. */
  function ahead(oid: string): boolean {
    const from = head?.oid;
    return from !== undefined && from !== null && from !== oid && reaches(repo.graph, oid, from) === true;
  }

  function branchAt(start: string, from: string) {
    const anchor = at === undefined ? rowAnchor('refRow', row.key) : rowAnchor('gitRow', at);
    if (anchor)
      gitUi.toggleNewBranch({ repo, start, from, anchor, align: at === undefined ? 'start' : 'center' });
  }

  function worktreeAt(start: string) {
    git.newWorktree({
      projectId,
      repoId: repo.id,
      start,
      oncreated: (made) => openWorktree(projectId, made),
    });
  }

  /** A chat in the worktree: New chat with it chosen in the project menu. */
  function chatIn(id: string) {
    sessions.home.pickWorktree(projectId, id);
    ui.newChat(projectId);
  }
</script>

<!-- What brings a branch and HEAD's branch together: a fast-forward where HEAD's is behind it. -->
{#snippet together(name: string, oid: string)}
  {#if ahead(oid)}
    <ContextMenu.Item onselect={() => void repo.act({ op: 'merge', name })}>
      {t('git.refs.forwardTo', { branch })}
    </ContextMenu.Item>
  {:else}
    <ContextMenu.Item onselect={() => void repo.act({ op: 'merge', name })}>
      {t('git.menu.merge', { branch })}
    </ContextMenu.Item>
    <ContextMenu.Item onselect={() => void repo.act({ op: 'rebase', onto: name })}>
      {t('git.menu.rebase', { branch })}
    </ContextMenu.Item>
  {/if}
{/snippet}
{#if row.kind === 'local'}
  {@const b = row.branch}
  {#if !b.current}
    <ContextMenu.Item
      keys={key('Enter')}
      onselect={() => {
        const elsewhere = repo.refs?.worktrees.find((w) => w.branch === b.name);
        if (b.worktree !== null && elsewhere) openWorktree(projectId, elsewhere);
        else repo.switchTo({ kind: 'local', name: b.name });
      }}
    >
      {t('git.menu.checkOut')}
    </ContextMenu.Item>
  {/if}
  {#if b.current && b.upstream !== null && !b.gone && free}
    <ContextMenu.Item onselect={() => repo.pull()}>{t('git.menu.pull')}</ContextMenu.Item>
  {:else if !b.current && b.behind && !b.ahead && b.worktree === null}
    <ContextMenu.Item onselect={() => void repo.act({ op: 'branchForward', name: b.name })}>
      {t('git.menu.forward')}
    </ContextMenu.Item>
  {/if}
  {#if b.current && row.push}
    <ContextMenu.Item onselect={() => repo.push()}>
      {t(b.upstream === null ? 'git.menu.publish' : 'git.menu.push')}
    </ContextMenu.Item>
  {:else if b.current && remotes.length === 0}
    <ContextMenu.Item onselect={() => repo.publish()}>{t('git.menu.publish')}</ContextMenu.Item>
  {/if}
  {#if !b.current && current !== null && free}
    <ContextMenu.Divider />
    {@render together(b.name, b.oid)}
  {/if}
  <ContextMenu.Divider />
  <ContextMenu.Item onselect={() => branchAt(b.oid, b.name)}>
    {t('git.menu.branchHere')}
  </ContextMenu.Item>
  <ContextMenu.Item onselect={() => worktreeAt(b.name)}>{t('git.menu.worktree')}</ContextMenu.Item>
  <ContextMenu.Item
    keys={key('F2')}
    onselect={() => gitDialogs.open({ kind: 'renameBranch', repo, name: b.name })}
  >
    {t('git.menu.rename')}
  </ContextMenu.Item>
  <ContextMenu.Item onselect={() => void copyText(b.name)}>{t('git.menu.copyName')}</ContextMenu.Item>
  {#if !b.current && b.worktree === null}
    <ContextMenu.Divider />
    <ContextMenu.Item
      danger
      keys={key('Del')}
      onselect={() => void repo.act({ op: 'branchDelete', name: b.name })}
    >
      {t('git.menu.delete')}
    </ContextMenu.Item>
  {/if}
{:else if row.kind === 'remote'}
  {@const full = `${row.remote}/${row.branch.name}`}
  {@const name = row.branch.name}
  {@const remote = row.remote}
  {@const oid = row.branch.oid}
  <ContextMenu.Item keys={key('Enter')} onselect={() => repo.switchTo({ kind: 'remote', remote, name })}>
    {t('git.menu.checkOut')}
  </ContextMenu.Item>
  {#if current !== null && free}
    {@render together(full, oid)}
  {/if}
  <ContextMenu.Item onselect={() => branchAt(oid, full)}>{t('git.menu.branchHere')}</ContextMenu.Item>
  <ContextMenu.Item onselect={() => void copyText(full)}>{t('git.menu.copyName')}</ContextMenu.Item>
  <ContextMenu.Divider />
  <ContextMenu.Item
    danger
    keys={key('Del')}
    onselect={() => void repo.act({ op: 'remoteBranchDelete', remote, name })}
  >
    {t('git.menu.deleteFrom', { remote: visibleText(remote) })}
  </ContextMenu.Item>
{:else if row.kind === 'pr'}
  {@const pr = row.pr}
  <ContextMenu.Item keys={key('Enter')} onselect={() => openPr(projectId, remotes, pr)}>
    {t('git.menu.open')}
  </ContextMenu.Item>
  {#if pr.canCheckOut}
    <ContextMenu.Item onselect={() => repo.switchTo({ kind: 'pr', remote: pr.remote, number: pr.number })}>
      {t('git.menu.checkOut')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item onselect={() => links.request(pr.url, { pane: false })}>
    {t('git.menu.openOutside')}
  </ContextMenu.Item>
  <ContextMenu.Item onselect={() => void copyText(pr.url)}>{t('git.menu.copyLink')}</ContextMenu.Item>
{:else if row.kind === 'worktree'}
  {@const w = row.worktree}
  {#if w.repo !== null}
    <ContextMenu.Item keys={key('Enter')} onselect={() => openWorktree(projectId, w)}>
      {t('git.menu.open')}
    </ContextMenu.Item>
  {/if}
  {#if w.worktreeId !== null && !w.missing}
    {@const id = w.worktreeId}
    <ContextMenu.Item onselect={() => chatIn(id)}>{t('git.menu.newChat')}</ContextMenu.Item>
  {/if}
  {@const folder = w.missing ? null : folderTarget(projectId, w)}
  {#if folder}
    <ContextMenu.Item onselect={() => void showInExplorer(folder)}>{t('git.menu.explorer')}</ContextMenu.Item>
  {/if}
  <ContextMenu.Item onselect={() => void copyText(w.path)}>{t('git.menu.copyPath')}</ContextMenu.Item>
  {#if !w.main && !w.missing}
    <ContextMenu.Item
      onselect={() =>
        void repo.act(
          w.locked ? { op: 'worktreeUnlock', path: w.path } : { op: 'worktreeLock', path: w.path },
        )}
    >
      {t(w.locked ? 'git.menu.unlock' : 'git.menu.lock')}
    </ContextMenu.Item>
  {/if}
  {#if !w.main}
    <ContextMenu.Divider />
    {#if w.missing}
      <ContextMenu.Item danger onselect={() => void repo.act({ op: 'worktreeForget', path: w.path })}>
        {t('git.menu.forget')}
      </ContextMenu.Item>
    {:else}
      <ContextMenu.Item danger onselect={() => git.removeWorktree({ repoId: repo.id, path: w.path })}>
        {t('git.menu.remove')}
      </ContextMenu.Item>
    {/if}
  {/if}
{:else if row.kind === 'stash'}
  {@const stash = row.stash}
  {#if free}
    <ContextMenu.Item onselect={() => void repo.act({ op: 'stashPop', oid: stash.oid })}>
      {t('git.menu.pop')}
    </ContextMenu.Item>
    <ContextMenu.Item onselect={() => void repo.act({ op: 'stashApply', oid: stash.oid })}>
      {t('git.menu.apply')}
    </ContextMenu.Item>
    <ContextMenu.Item onselect={() => gitDialogs.open({ kind: 'stashBranch', repo, stash })}>
      {t('git.menu.branchFrom')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item onselect={() => gitDialogs.open({ kind: 'renameStash', repo, stash })}>
    {t('git.menu.rename')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
  <ContextMenu.Item
    danger
    keys={key('Del')}
    onselect={() => gitDialogs.open({ kind: 'dropStash', repo, stash })}
  >
    {t('git.menu.drop')}
  </ContextMenu.Item>
{:else if row.kind === 'tag'}
  {@const tag = row.tag}
  {#if at === undefined}
    <ContextMenu.Item keys="Enter" onselect={() => repo.show(tag.oid, row.key)}>
      {t('git.menu.showCommit')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item onselect={() => repo.switchTo({ kind: 'tag', name: tag.name })}>
    {t('git.menu.checkOut')}
  </ContextMenu.Item>
  <ContextMenu.Item onselect={() => branchAt(tag.oid, tag.name)}>{t('git.menu.branchHere')}</ContextMenu.Item>
  {#if pushTo !== undefined}
    <ContextMenu.Item onselect={() => void repo.act({ op: 'tagPush', remote: pushTo, name: tag.name })}>
      {t('git.menu.pushTo', { remote: visibleText(pushTo) })}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item onselect={() => void copyText(tag.name)}>{t('git.menu.copyName')}</ContextMenu.Item>
  <ContextMenu.Divider />
  <ContextMenu.Item
    danger
    keys={key('Del')}
    onselect={() => gitDialogs.open({ kind: 'deleteTag', repo, name: tag.name })}
  >
    {t('git.menu.delete')}
  </ContextMenu.Item>
  {#if pushTo !== undefined}
    <ContextMenu.Item
      danger
      onselect={() => void repo.act({ op: 'remoteTagDelete', remote: pushTo, name: tag.name })}
    >
      {t('git.menu.deleteFrom', { remote: visibleText(pushTo) })}
    </ContextMenu.Item>
  {/if}
{/if}
