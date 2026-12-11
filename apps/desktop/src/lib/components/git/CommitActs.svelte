<script lang="ts">
  // What a commit does for HEAD's branch, in the menu of the commit and in that of a name at it: a
  // new branch at it; the commit applied onto HEAD (Cherry-pick); HEAD's branch rebased onto it (by a
  // name at it: git's rebase goes onto a name) or reset to it, soft, mixed or hard; the commit taken
  // back (Revert). HEAD's branch moves only by these and by Merge. A row that cannot apply stays, off,
  // and says why; what decides it is read when the menu opens (`facts`), never after.
  import { ContextMenu } from '$lib/components/ui';
  import { Cherry, GitBranchPlus, GitCompare, Locate, RotateCcw } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { ResetMode, Tip } from '$lib/git/api';
  import type { CommitFacts } from '$lib/git/menuFacts';
  import { cherryPick } from '$lib/git/pick';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { unfinishedWhy } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    repo: RepoState;
    id: string;
    facts: CommitFacts;
    /** Where Cherry-pick's choice of a branch hangs, for a commit HEAD has. */
    anchor: () => HTMLElement | null;
    onbranch: () => void;
    /** Rebase onto this commit, by the name given (null: none is at it); undefined: not offered. */
    rebaseBy?: Tip | null;
  }

  let { repo, id, facts, anchor, onbranch, rebaseBy }: Props = $props();
  const t = i18n.t;

  let head = $derived(repo.detail?.brief.head ?? null);
  let current = $derived(head?.kind === 'branch' ? head.branch : null);
  /** HEAD's branch as the rows name it; a detached HEAD is HEAD. */
  let branch = $derived(visibleText(current ?? 'HEAD'));
  let op = $derived(repo.detail?.op ?? null);
  let busy = $derived(op ? unfinishedWhy(op) : undefined);
  let there = $derived(head?.oid === id ? t('git.why.atCommit', { branch }) : undefined);

  let pickWhy = $derived(busy);
  let revertWhy = $derived(busy ?? (facts.inHead === false ? t('git.why.notInHead', { branch }) : undefined));
  let rebaseWhy = $derived(
    busy ??
      (current === null
        ? t('git.why.noBranch')
        : (there ?? (rebaseBy === null ? t('git.why.noName') : undefined))),
  );
  let resetWhy = $derived(busy ?? there);
  let resets = $derived(t('git.menu.reset', { branch }));

  function pick() {
    const at = anchor();
    if (at) void cherryPick(repo, id, at);
  }

  /** Soft and mixed move at once; hard asks first, always: it discards work. */
  function reset(mode: ResetMode) {
    void repo.act({ op: 'reset', commit: id, mode });
  }
</script>

<ContextMenu.Item icon={GitBranchPlus} onselect={onbranch}>{t('git.menu.branchHere')}</ContextMenu.Item>
<ContextMenu.Item icon={Cherry} why={pickWhy} onselect={pick}>{t('git.menu.pick')}</ContextMenu.Item>
{#if rebaseBy !== undefined}
  <ContextMenu.Item
    icon={GitCompare}
    why={rebaseWhy}
    onselect={() => rebaseBy && void repo.act({ op: 'rebase', onto: rebaseBy.name })}
  >
    {t('git.menu.rebaseHere', { branch })}
  </ContextMenu.Item>
{/if}
{#if resetWhy}
  <ContextMenu.Item icon={Locate} why={resetWhy} more onselect={() => {}}>{resets}</ContextMenu.Item>
{:else}
  <ContextMenu.Sub>
    <ContextMenu.SubTrigger icon={Locate}>{resets}</ContextMenu.SubTrigger>
    <ContextMenu.SubContent label={resets}>
      <ContextMenu.Item detail={t('git.menu.resetSoftHint')} onselect={() => reset('soft')}>
        {t('git.menu.resetSoft')}
      </ContextMenu.Item>
      <ContextMenu.Item detail={t('git.menu.resetMixedHint')} onselect={() => reset('mixed')}>
        {t('git.menu.resetMixed')}
      </ContextMenu.Item>
      <ContextMenu.Item danger detail={t('git.menu.resetHardHint')} onselect={() => reset('hard')}>
        {t('git.menu.resetHard')}
      </ContextMenu.Item>
    </ContextMenu.SubContent>
  </ContextMenu.Sub>
{/if}
<ContextMenu.Item
  icon={RotateCcw}
  why={revertWhy}
  onselect={() => void repo.act({ op: 'revert', commit: id })}
>
  {t('git.menu.revert')}
</ContextMenu.Item>
