<script lang="ts">
  // The menu of a commit.
  import { ContextMenu } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitDialogs } from '$lib/git';
  import type { ResetMode } from '$lib/git/api';
  import { openWorktree } from '$lib/git/open';
  import { cherryPick } from '$lib/git/pick';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi, rowAnchor } from '$lib/git/ui.svelte';
  import { commitUrl } from '$lib/git/urls';
  import { hostName } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import { copyText } from '$lib/workspace/external';

  let { projectId, repo, id }: { projectId: string; repo: RepoState; id: string } = $props();
  const t = i18n.t;

  let read = $derived(repo.commitOf(id));
  $effect(() => repo.readCommit(id));
  let view = $derived(read?.view ?? null);
  let commit = $derived(repo.graph.commits[repo.graph.indexOf(id)] ?? null);
  let subject = $derived(view?.subject ?? commit?.subject ?? '');
  let head = $derived(repo.detail?.brief.head ?? null);
  let branch = $derived(head?.kind === 'branch' ? head.branch : null);
  let free = $derived(repo.detail?.op === null);
  let page = $derived.by(() => {
    if (view && !view.pushed) return null;
    const upstream = repo.detail?.upstream?.remote;
    const remotes = repo.detail?.remotes ?? [];
    const order = [...remotes.filter((r) => r.name === upstream), ...remotes];
    const remote = order.find((r) => commitUrl(r, id) !== null);
    const url = remote && commitUrl(remote, id);
    return remote && url ? { url, host: hostName(remote) } : null;
  });

  function branchHere() {
    const anchor = rowAnchor('gitRow', id);
    if (anchor) gitUi.toggleNewBranch({ repo, start: id, from: id.slice(0, 7), anchor, align: 'center' });
  }

  function worktreeHere() {
    git.newWorktree({
      projectId,
      repoId: repo.id,
      start: id,
      oncreated: (made) => openWorktree(projectId, made),
    });
  }

  function pick() {
    const anchor = rowAnchor('gitRow', id);
    if (anchor) void cherryPick(repo, id, anchor);
  }

  /**
   * The branch moves here at once. Discarding asks first when the core names changes it would lose;
   * with none, the question names nothing and is answered here.
   */
  function move(mode: ResetMode) {
    void repo.act({ op: 'reset', commit: id, mode }, (need) =>
      need.kind === 'resetHard' && need.files.length === 0 ? { kind: 'yes' } : null,
    );
  }
</script>

{#if head?.oid !== id || head.kind === 'branch'}
  <ContextMenu.Item onselect={() => repo.switchTo({ kind: 'commit', id })}>
    {t('git.menu.checkOut')}
  </ContextMenu.Item>
{/if}
<ContextMenu.Item onselect={branchHere}>{t('git.menu.branchHere')}</ContextMenu.Item>
<ContextMenu.Item onselect={worktreeHere}>{t('git.menu.worktreeHere')}</ContextMenu.Item>
<ContextMenu.Item onselect={() => gitDialogs.open({ kind: 'tag', repo, commit: id })}>
  {t('git.menu.tagHere')}
</ContextMenu.Item>
{#if free}
  <ContextMenu.Divider />
  <ContextMenu.Item onselect={pick}>{t('git.menu.pick')}</ContextMenu.Item>
  {#if view?.inHead !== false}
    <ContextMenu.Item onselect={() => void repo.act({ op: 'revert', commit: id })}>
      {t('git.menu.revert')}
    </ContextMenu.Item>
  {/if}
{/if}
<ContextMenu.Divider />
<ContextMenu.Item onselect={() => void copyText(id)}>{t('git.menu.copyHash')}</ContextMenu.Item>
<ContextMenu.Item
  onselect={() => void copyText(view && view.body !== '' ? `${subject}\n\n${view.body}` : subject)}
>
  {t('git.menu.copyMessage')}
</ContextMenu.Item>
{#if page}
  {@const url = page.url}
  <ContextMenu.Item onselect={() => links.request(url)}>
    {t('git.menu.openOn', { host: visibleText(page.host) })}
  </ContextMenu.Item>
{/if}
{#if branch !== null && free && head?.oid !== id}
  {@const moves = t('git.menu.move', { branch: visibleText(branch) })}
  <ContextMenu.Divider />
  <ContextMenu.Sub>
    <ContextMenu.SubTrigger>{moves}</ContextMenu.SubTrigger>
    <ContextMenu.SubContent label={moves}>
      <ContextMenu.Item detail={t('git.menu.moveSoftHint')} onselect={() => move('soft')}>
        {t('git.menu.moveSoft')}
      </ContextMenu.Item>
      <ContextMenu.Item detail={t('git.menu.moveMixedHint')} onselect={() => move('mixed')}>
        {t('git.menu.moveMixed')}
      </ContextMenu.Item>
      <ContextMenu.Item danger detail={t('git.menu.moveHardHint')} onselect={() => move('hard')}>
        {t('git.menu.moveHard')}
      </ContextMenu.Item>
    </ContextMenu.SubContent>
  </ContextMenu.Sub>
{/if}
