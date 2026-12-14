<script lang="ts">
  // The menu of a row of the refs, of a branch of the branch menu (its ›; the refs' keys are not said),
  // or of a name at a commit of the graph (`at`: that commit; its popovers hang at the graph's row,
  // and the refs' keys are not said). Each row has its mark. A branch's groups go as GitKraken's:
  // first what brings it together with HEAD's branch, naming both (Fast-forward HEAD's to it, only
  // where HEAD's is behind it; Merge it into HEAD's; Rebase HEAD's onto it); going there (Check out, a
  // worktree from it); its remote; what the commit it stands at does for HEAD's branch (`CommitActs`:
  // a branch there, Cherry-pick, Reset HEAD's branch to it, Revert); Solo and Hide; its name and
  // commit copied; what deletes it last, in red. A row that cannot apply now stays, off, saying why;
  // what does not apply to the name at all is left out. A local branch is pulled and pushed from here
  // whether it is checked out or not (another one's pull goes only forward), and what it follows is
  // set or taken away here. A branch checked out in another worktree is that worktree's row with the
  // branch's rows in it, one menu: Open stands for its Check out, Remove for its Delete.
  import { ContextMenu } from '@monolith/design-system';
  import {
    ArchiveRestore,
    ArrowDownToLine,
    ArrowUpFromLine,
    Copy,
    ExternalLink,
    Eye,
    EyeOff,
    FastForward,
    Focus,
    FolderOpen,
    FolderPlus,
    GitBranchPlus,
    GitCommitHorizontal,
    GitCompare,
    GitMerge,
    GitPullRequest,
    Hash,
    Link,
    Link2,
    Locate,
    Lock,
    LockOpen,
    LogIn,
    MessageSquarePlus,
    Pencil,
    Pop,
    Trash2,
    Unlink,
    X,
  } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git, gitDialogs } from '$lib/git';
  import { reaches } from '$lib/git/graph/reach';
  import { commitFacts } from '$lib/git/menuFacts';
  import {
    checkOut,
    checkOutRemote,
    folderTarget,
    openPr,
    openWorktree,
    showInExplorer,
  } from '$lib/git/open';
  import type { RefRow } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusKeyOf, hideOf, soloOf, withoutOf } from '$lib/git/solo';
  import { gitUi, rowAnchor } from '$lib/git/ui.svelte';
  import { branchUrl } from '$lib/git/urls';
  import { hostName, unfinishedWhy } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout, links, sessions, ui } from '$lib/stores';
  import { copyText } from '$lib/workspace/external';
  import CommitActs from './CommitActs.svelte';

  type LocalRow = Extract<RefRow, { kind: 'local' }>;

  interface Props {
    projectId: string;
    repo: RepoState;
    row: RefRow;
    at?: string;
    /** A worktree's: its branch, whose rows are in its menu, after Solo and Hide. */
    local?: LocalRow | null;
    /** The refs' keys are said: not where its row is no row of theirs (the branch menu's). */
    keyed?: boolean;
  }

  let { projectId, repo, row, at, local = null, keyed = true }: Props = $props();
  const t = i18n.t;

  let head = $derived(repo.detail?.brief.head ?? null);
  let current = $derived(head?.kind === 'branch' ? head.branch : null);
  let op = $derived(repo.detail?.op ?? null);
  let free = $derived(op === null);
  /** Why nothing that moves HEAD's branch runs now. */
  let busy = $derived(op ? unfinishedWhy(op) : undefined);
  let remotes = $derived(repo.detail?.remotes ?? []);
  let pushTo = $derived(repo.detail?.push?.remote ?? remotes[0]?.name);
  /** The keys the refs' list has for a row; the graph has none of them. */
  const key = (keys: string) => (at === undefined && keyed ? keys : undefined);

  /** HEAD's branch is behind `oid` and can move there: a merge of it is a fast-forward. */
  function ahead(oid: string): boolean {
    const from = head?.oid;
    return from !== undefined && from !== null && from !== oid && reaches(repo.graph, oid, from) === true;
  }

  /** Where a popover of the menu hangs: its row among the refs, or the graph's row. */
  const rowOf = () => (at === undefined ? rowAnchor('refRow', row.key) : rowAnchor('gitRow', at));

  function branchAt(start: string, from: string) {
    const anchor = rowOf();
    // Under a graph's row's middle; at the start of a row of the refs, or of the tool it falls back to.
    const align = anchor?.dataset.gitRow === undefined ? 'start' : 'center';
    if (anchor) gitUi.toggleNewBranch({ repo, start, from, anchor, align });
  }

  function worktreeAt(start: string) {
    git.newWorktree({
      projectId,
      repoId: repo.id,
      start,
      oncreated: (made) => openWorktree(projectId, made),
    });
  }

  /** A chat in the worktree: New chat with it chosen on its branch plate. */
  function chatIn(id: string) {
    sessions.home.pickWorktree(projectId, id);
    ui.newChat(projectId);
  }
</script>

<!-- Solo and Hide of the branch in the graph: what it does not reach, or only it reaches, goes faint. -->
{#snippet focusRows(key: string)}
  {@const focus = repo.focus}
  {#if focus?.mode === 'solo'}
    {#if focus.names.includes(key)}
      <ContextMenu.Item icon={X} onselect={() => (repo.focus = withoutOf(focus, key))}>
        {t('git.solo.remove')}
      </ContextMenu.Item>
    {:else}
      <ContextMenu.Item icon={Focus} onselect={() => (repo.focus = soloOf(focus, key, true))}>
        {t('git.solo.add')}
      </ContextMenu.Item>
    {/if}
  {:else}
    <ContextMenu.Item icon={Focus} onselect={() => (repo.focus = soloOf(focus, key, false))}>
      {t('git.solo.solo')}
    </ContextMenu.Item>
    {#if focus?.names.includes(key)}
      <ContextMenu.Item icon={Eye} onselect={() => (repo.focus = withoutOf(focus, key))}>
        {t('git.solo.show')}
      </ContextMenu.Item>
    {:else}
      <ContextMenu.Item icon={EyeOff} onselect={() => (repo.focus = hideOf(focus, key))}>
        {t('git.solo.hide')}
      </ContextMenu.Item>
    {/if}
  {/if}
  {#if focus}
    <ContextMenu.Item icon={Eye} onselect={() => (repo.focus = null)}>
      {t('git.solo.showAll')}
    </ContextMenu.Item>
  {/if}
{/snippet}

<!-- What brings a branch and HEAD's branch together, each naming both: first a fast-forward where
     HEAD's is behind it (git's merge goes only forward there), then Merge and Rebase. Off, saying
     why, while HEAD is on no branch or something is unfinished. -->
{#snippet together(name: string, oid: string)}
  {@const why = busy ?? (current === null ? t('git.why.noBranch') : undefined)}
  {@const names = { branch: visibleText(current ?? 'HEAD'), name: visibleText(name) }}
  {#if ahead(oid)}
    <ContextMenu.Item icon={FastForward} {why} onselect={() => void repo.act({ op: 'merge', name })}>
      {t('git.menu.forwardTo', names)}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item icon={GitMerge} {why} onselect={() => void repo.act({ op: 'merge', name })}>
    {t('git.menu.merge', names)}
  </ContextMenu.Item>
  <ContextMenu.Item icon={GitCompare} {why} onselect={() => void repo.act({ op: 'rebase', onto: name })}>
    {t('git.menu.rebase', names)}
  </ContextMenu.Item>
{/snippet}
<!-- What the commit a name stands at does for HEAD's branch, decided as the menu opens. -->
{#snippet acts(oid: string, from: string)}
  {@const facts = commitFacts(repo, oid)}
  <CommitActs {repo} id={oid} {facts} anchor={rowOf} onbranch={() => branchAt(oid, from)} />
{/snippet}
<!-- A local branch's rows. `there`: in its worktree's menu, after the worktree's Open; its Check out
     and Delete are the worktree's Open and Remove, its Solo and Hide the worktree's. -->
{#snippet localRows(row: LocalRow, there: boolean)}
  {@const b = row.branch}
  {@const goes = !b.current && !there}
  {@const remoteUp =
    b.upstream !== null && !b.gone && remotes.some((r) => b.upstream?.startsWith(`${r.name}/`))}
  {@const pulls = b.current && b.upstream !== null && !b.gone && free}
  {@const pullsIt = !b.current && remoteUp && b.worktree === null}
  {@const forwards = !pulls && !pullsIt && !b.current && Boolean(b.behind) && !b.ahead && b.worktree === null}
  {@const pushes = b.current && row.push}
  {@const pushesIt = !b.current && b.upstream !== null && !b.gone && (b.ahead ?? 0) > 0}
  {@const publishesIt = !b.current && b.upstream === null && remotes.length > 0}
  {@const publishes = !pushes && b.current && remotes.length === 0}
  {@const follows = remotes.length > 0 || b.upstream !== null}
  {@const syncs = pulls || pullsIt || forwards || pushes || pushesIt || publishesIt || publishes || follows}
  {#if !b.current}
    {@render together(b.name, b.oid)}
    <ContextMenu.Divider />
  {/if}
  {#if goes}
    <ContextMenu.Item icon={LogIn} keys={key('Enter')} onselect={() => checkOut(projectId, repo, b.name)}>
      {t('git.menu.checkOut')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item icon={FolderPlus} onselect={() => worktreeAt(b.name)}>
    {t('git.menu.worktreeFrom', { name: visibleText(b.name) })}
  </ContextMenu.Item>
  {#if syncs}
    <ContextMenu.Divider />
    {#if pulls}
      <ContextMenu.Item icon={ArrowDownToLine} onselect={() => repo.pull()}>
        {t('git.menu.pull')}
      </ContextMenu.Item>
    {:else if pullsIt}
      <ContextMenu.Item
        icon={ArrowDownToLine}
        onselect={() => void repo.act({ op: 'branchPull', name: b.name })}
      >
        {t('git.menu.pull')}
      </ContextMenu.Item>
    {:else if forwards}
      <ContextMenu.Item
        icon={FastForward}
        onselect={() => void repo.act({ op: 'branchForward', name: b.name })}
      >
        {t('git.menu.forward')}
      </ContextMenu.Item>
    {/if}
    {#if pushes}
      <ContextMenu.Item icon={ArrowUpFromLine} onselect={() => repo.push()}>
        {t(b.upstream === null ? 'git.menu.publish' : 'git.menu.push')}
      </ContextMenu.Item>
    {:else if pushesIt || publishesIt}
      {@const [only] = remotes.length === 1 ? remotes : []}
      <ContextMenu.Item
        icon={ArrowUpFromLine}
        onselect={() => void repo.act({ op: 'branchPush', name: b.name })}
      >
        {pushesIt
          ? t('git.menu.push')
          : only
            ? t('git.menu.publishTo', { remote: visibleText(only.name) })
            : t('git.menu.publishSome')}
      </ContextMenu.Item>
    {:else if publishes}
      <ContextMenu.Item icon={ArrowUpFromLine} onselect={() => repo.publish()}>
        {t('git.menu.publish')}
      </ContextMenu.Item>
    {/if}
    {#if remotes.length > 0}
      <ContextMenu.Item
        icon={Link}
        onselect={() => gitDialogs.open({ kind: 'upstream', repo, name: b.name, current: b.upstream })}
      >
        {t('git.menu.setUpstream')}
      </ContextMenu.Item>
    {/if}
    {#if b.upstream !== null}
      <ContextMenu.Item
        icon={Unlink}
        onselect={() => void repo.act({ op: 'branchUpstream', name: b.name, upstream: null })}
      >
        {t('git.menu.unsetUpstream')}
      </ContextMenu.Item>
    {/if}
  {/if}
  <ContextMenu.Divider />
  {@render acts(b.oid, b.name)}
  {#if !there}
    <ContextMenu.Divider />
    {@render focusRows(row.key)}
  {/if}
  <ContextMenu.Divider />
  <ContextMenu.Item
    icon={Pencil}
    keys={key('F2')}
    onselect={() => gitDialogs.open({ kind: 'renameBranch', repo, name: b.name })}
  >
    {t('git.menu.rename')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={Copy} onselect={() => void copyText(b.name)}>
    {t('git.menu.copyBranchName')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={Hash} onselect={() => void copyText(b.oid)}>
    {t('git.menu.copyHash')}
  </ContextMenu.Item>
  {#if !b.current && b.worktree === null && !there}
    <ContextMenu.Divider />
    <ContextMenu.Item
      icon={Trash2}
      danger
      keys={key('Del')}
      onselect={() => void repo.act({ op: 'branchDelete', name: b.name })}
    >
      {t('git.menu.delete')}
    </ContextMenu.Item>
  {/if}
{/snippet}
{#if row.kind === 'local'}
  {@render localRows(row, false)}
{:else if row.kind === 'remote'}
  {@const full = `${row.remote}/${row.branch.name}`}
  {@const name = row.branch.name}
  {@const remote = row.remote}
  {@const oid = row.branch.oid}
  {@const host = remotes.find((r) => r.name === remote)}
  {@const url = host ? branchUrl(host, name) : null}
  {@render together(full, oid)}
  <ContextMenu.Divider />
  <ContextMenu.Item
    icon={LogIn}
    keys={key('Enter')}
    onselect={() => checkOutRemote(projectId, repo, remote, name)}
  >
    {t('git.menu.checkOut')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
  {@render acts(oid, full)}
  <ContextMenu.Divider />
  {@render focusRows(row.key)}
  <ContextMenu.Divider />
  <ContextMenu.Item icon={Copy} onselect={() => void copyText(full)}>
    {t('git.menu.copyBranchName')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={Hash} onselect={() => void copyText(oid)}>
    {t('git.menu.copyHash')}
  </ContextMenu.Item>
  {#if host && url}
    {@const on = visibleText(hostName(host))}
    <ContextMenu.Item icon={Link2} onselect={() => void copyText(url)}>
      {t('git.menu.copyLinkOn', { host: on })}
    </ContextMenu.Item>
    <ContextMenu.Item icon={ExternalLink} onselect={() => links.request(url)}>
      {t('git.menu.openOn', { host: on })}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Divider />
  <ContextMenu.Item
    icon={Trash2}
    danger
    keys={key('Del')}
    onselect={() => void repo.act({ op: 'remoteBranchDelete', remote, name })}
  >
    {t('git.menu.deleteFrom', { remote: visibleText(remote) })}
  </ContextMenu.Item>
{:else if row.kind === 'pr'}
  {@const pr = row.pr}
  <ContextMenu.Item icon={GitPullRequest} keys={key('Enter')} onselect={() => openPr(projectId, remotes, pr)}>
    {t('git.menu.open')}
  </ContextMenu.Item>
  {#if pr.canCheckOut}
    <ContextMenu.Item
      icon={LogIn}
      onselect={() => repo.switchTo({ kind: 'pr', remote: pr.remote, number: pr.number })}
    >
      {t('git.menu.checkOut')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Divider />
  <ContextMenu.Item icon={ExternalLink} onselect={() => links.request(pr.url, { pane: false })}>
    {t('git.menu.openOutside')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={Link2} onselect={() => void copyText(pr.url)}>
    {t('git.menu.copyLink')}
  </ContextMenu.Item>
{:else if row.kind === 'worktree'}
  {@const w = row.worktree}
  {@const opens = w.repo !== null}
  {@const chats = w.worktreeId !== null && !w.missing}
  {@const folder = w.missing ? null : folderTarget(projectId, w)}
  {#if opens}
    <ContextMenu.Item icon={LogIn} keys={key('Enter')} onselect={() => openWorktree(projectId, w)}>
      {t('git.menu.open')}
    </ContextMenu.Item>
  {/if}
  {#if chats && w.worktreeId !== null}
    {@const id = w.worktreeId}
    <ContextMenu.Item icon={MessageSquarePlus} onselect={() => chatIn(id)}>
      {t('git.menu.newChat')}
    </ContextMenu.Item>
  {/if}
  {#if opens || chats}<ContextMenu.Divider />{/if}
  {#if local}
    {@render localRows(local, true)}
    <ContextMenu.Divider />
  {/if}
  {@const branchKey = focusKeyOf(row)}
  {#if branchKey}
    {@render focusRows(branchKey)}
    <ContextMenu.Divider />
  {/if}
  {#if folder}
    <ContextMenu.Item icon={FolderOpen} onselect={() => void showInExplorer(folder)}>
      {t('git.menu.explorer')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item icon={Copy} onselect={() => void copyText(w.path)}>
    {t('git.menu.copyPath')}
  </ContextMenu.Item>
  {#if !w.main && !w.missing}
    <ContextMenu.Item
      icon={w.locked ? LockOpen : Lock}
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
      <ContextMenu.Item
        icon={Trash2}
        danger
        onselect={() => void repo.act({ op: 'worktreeForget', path: w.path })}
      >
        {t('git.menu.forget')}
      </ContextMenu.Item>
    {:else}
      <ContextMenu.Item
        icon={Trash2}
        danger
        onselect={() => git.removeWorktree({ repoId: repo.id, path: w.path })}
      >
        {t('git.menu.remove')}
      </ContextMenu.Item>
    {/if}
  {/if}
{:else if row.kind === 'stash'}
  {@const stash = row.stash}
  {#if free}
    <ContextMenu.Item icon={Pop} onselect={() => void repo.act({ op: 'stashPop', oid: stash.oid })}>
      {t('git.menu.pop')}
    </ContextMenu.Item>
    <ContextMenu.Item
      icon={ArchiveRestore}
      onselect={() => void repo.act({ op: 'stashApply', oid: stash.oid })}
    >
      {t('git.menu.apply')}
    </ContextMenu.Item>
    <ContextMenu.Item
      icon={GitBranchPlus}
      onselect={() => gitDialogs.open({ kind: 'stashBranch', repo, stash })}
    >
      {t('git.menu.branchFrom')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item icon={Pencil} onselect={() => gitDialogs.open({ kind: 'renameStash', repo, stash })}>
    {t('git.menu.rename')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
  <ContextMenu.Item
    icon={Trash2}
    danger
    keys={key('Del')}
    onselect={() => gitDialogs.open({ kind: 'dropStash', repo, stash })}
  >
    {t('git.menu.drop')}
  </ContextMenu.Item>
{:else if row.kind === 'tag'}
  {@const tag = row.tag}
  {#if at === undefined}
    <ContextMenu.Item
      icon={Locate}
      keys="Enter"
      onselect={() => {
        repo.show(tag.oid, row.key);
        layout.showColumn('commit');
      }}
    >
      {t('git.menu.showCommit')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item
    icon={GitCommitHorizontal}
    onselect={() => repo.switchTo({ kind: 'tag', name: tag.name })}
  >
    {t('git.menu.checkOut')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
  {@render acts(tag.oid, tag.name)}
  <ContextMenu.Divider />
  {#if pushTo !== undefined}
    <ContextMenu.Item
      icon={ArrowUpFromLine}
      onselect={() => void repo.act({ op: 'tagPush', remote: pushTo, name: tag.name })}
    >
      {t('git.menu.pushTo', { remote: visibleText(pushTo) })}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item icon={Copy} onselect={() => void copyText(tag.name)}>
    {t('git.menu.copyName')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={Hash} onselect={() => void copyText(tag.oid)}>
    {t('git.menu.copyHash')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
  <ContextMenu.Item
    icon={Trash2}
    danger
    keys={key('Del')}
    onselect={() => gitDialogs.open({ kind: 'deleteTag', repo, name: tag.name })}
  >
    {t('git.menu.delete')}
  </ContextMenu.Item>
  {#if pushTo !== undefined}
    <ContextMenu.Item
      icon={Trash2}
      danger
      onselect={() => void repo.act({ op: 'remoteTagDelete', remote: pushTo, name: tag.name })}
    >
      {t('git.menu.deleteFrom', { remote: visibleText(pushTo) })}
    </ContextMenu.Item>
  {/if}
{/if}
