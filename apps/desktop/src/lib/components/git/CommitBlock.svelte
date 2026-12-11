<script lang="ts" module>
  /**
   * The message's height, px: it grows with what is typed from the least to the most. With 12 over
   * and under it its box is 92 at the least (`min-h-message`) and 240 at the most.
   */
  export const MESSAGE = { min: 68, max: 216 } as const;
</script>

<script lang="ts">
  // The commit at the foot of a pane: its message, who it is made as, and the commit button. Its
  // menu chooses what the button does, Commit or Commit and push (kept for the checkout), and
  // switches Skip hooks and Amend for the next commit; only the button or Ctrl+Enter runs it. The
  // draft is the checkout's, so the panel and the Git tab have the same. While something is in
  // progress the button finishes it once no conflict is left: a merge's commit ("Commit and merge",
  // its message git's; "Commit, merge and push" where the button pushes), Continue of a rebase, a
  // pick or a revert (the message git's own). Where the project has several repositories, what it
  // commits into names the repository too.
  import { Button, CardList, Keys, Menu, SplitButton, Textarea } from '@monolith/design-system';
  import {
    ArrowUpFromLine,
    GitCommitHorizontal,
    GitMerge,
    PenLine,
    ShieldOff,
  } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import { refusalText } from '$lib/git-profiles/model';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { doneText, runText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keysMoveFocus } from '$lib/keys/modality';
  import { isMac } from '$lib/platform';
  import IdentityPicker from '../git-profiles/IdentityPicker.svelte';
  import { keepsClear } from '../shell/notices';
  import { commitState } from './commitState';
  import { primaryCaps } from './toolbar';

  let {
    projectId,
    repo,
    most = MESSAGE.max,
  }: {
    projectId: string;
    repo: RepoState;
    /** How high the message grows at most, px: less where the lists over the block need the room. */
    most?: number;
  } = $props();
  const t = i18n.t;
  /** What runs it from the message: Ctrl+Enter, ⌘ Enter on macOS (the box takes either). */
  const keys = primaryCaps('Enter');

  let box = $state<HTMLTextAreaElement | null>(null);
  let foot = $state<HTMLElement | null>(null);
  /** The card: the profile menu's right edge stands on its own. */
  let card = $derived(foot?.closest<HTMLElement>('[data-card]') ?? null);
  let given = $derived(repo.given);
  let pickFailed = $derived(gitProfiles.pickFailed.get(repo.id) ?? null);
  /** A detached HEAD has no branch to push: Commit and push is off. */
  let detached = $derived(repo.head?.kind === 'detached');
  /**
   * What is in progress that the button finishes, whether it goes on with it instead of committing,
   * and why it cannot run (its tooltip: the button always says what it does).
   */
  let facts = $derived(commitState(repo));
  let finishes = $derived(facts.finishes);
  let proceeds = $derived(facts.proceeds);
  let off = $derived(facts.off);

  let remotes = $derived((repo.detail?.remotes.length ?? 0) > 0);
  let pushTo = $derived(repo.detail?.push?.name ?? null);
  let commitRun = $derived(repo.runs('commit', 'proceed'));
  let pushRun = $derived(repo.sending === 'push' ? repo.runs('push', 'forcePush') : null);
  let busy = $derived(repo.sending !== null || commitRun !== null);
  let done = $derived(repo.sent !== null && !busy);
  let label = $derived.by(() => {
    const run = pushRun ?? commitRun;
    if (run) return t('git.commit.running', { what: runText(run.op, repo) });
    if (repo.sending === 'push') return t('git.commit.pushing');
    if (repo.sending === 'commit')
      return t('git.commit.running', { what: t(repo.amend ? 'git.run.amend' : 'git.run.commit') });
    if (repo.sent) return doneText(repo.sent.op, repo.sent.before);
    // A merge's commit that the button pushes after it says so too.
    if (finishes && (proceeds || !repo.pushes)) return finishes;
    if (finishes) return remotes ? t('git.commit.mergePush') : t('git.commit.mergePublish');
    if (!repo.pushes) return repo.amend ? t('git.commit.amend') : t('git.commit.label');
    if (remotes) return repo.amend ? t('git.commit.amendPush') : t('git.commit.commitPush');
    return repo.amend ? t('git.commit.amendPublish') : t('git.commit.commitPublish');
  });
  /** Where the project has several repositories, the one it commits into is named. */
  let into = $derived.by(() => {
    const branch = repo.head?.label ?? '';
    if (git.repositories(projectId).length < 2) return t('git.commit.into', { branch });
    return t('git.commit.intoRepo', { repo: visibleText(git.nameOf(projectId, repo.view)), branch });
  });
  let then = $derived(
    !remotes
      ? t('git.commit.thenPublish')
      : pushTo
        ? t('git.commit.thenPush', { to: pushTo })
        : t('git.commit.thenPushAny'),
  );
  /** What is on for the next commit: the chevron's dot, and its name. */
  let marks = $derived([
    ...(repo.skipHooks ? [t('git.commit.skipHooks')] : []),
    ...(repo.amend ? [t('git.commit.amendLast')] : []),
  ]);

  /**
   * Why it waits, passed on to the button's `why` (`Pressable`): `SplitButton` names only its `off`
   * look, which says the reason in the label's place.
   */
  let waits = $derived<{ why?: string }>(busy || done || off === undefined ? {} : { why: off });

  function commit() {
    if (off !== undefined) return;
    if (proceeds) void repo.act({ op: 'proceed' });
    else void repo.send();
  }

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      leave(event.currentTarget);
    }
  }

  /**
   * Esc leaves the field for the pane's files, on the row Tab comes back to; without files for the
   * graph of the Git tab on screen (the window stands beside it), else for the next control of the
   * block. The focus never falls to the page. A key moved it: its ring shows where it went, also
   * after a click into the field.
   */
  function leave(field: HTMLElement) {
    const pane = field.closest('[data-git-pane]');
    const rows = [...(pane?.querySelectorAll<HTMLElement>('[data-file-row] button') ?? [])];
    const graph = [...document.querySelectorAll<HTMLElement>('[data-git-tab] [data-git-rows]')].find(
      (el) => !el.closest('[inert]'),
    );
    const own = [
      ...(field.closest('[data-foot]')?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []),
    ];
    const to = rows.find((b) => b.tabIndex === 0) ?? rows[0] ?? graph ?? own[0];
    if (!to) {
      field.blur();
      return;
    }
    keysMoveFocus();
    to.focus();
  }

  // A command asked for it.
  $effect(() => {
    if (gitUi.message !== repo.id || !box) return;
    box.focus();
    gitUi.message = null;
  });
</script>

<!-- Its card is the message's field, which keeps a field's edge: no section, in a body of sections
     too. -->
<CardList label={t('git.commit.label')} section={false}>
  <!-- The box's own padding is the text's: a press anywhere in the cell is one in the box. -->
  <label class="block min-h-message cursor-text px-3.5 py-3" data-measure="git-message" {@attach keepsClear}>
    <span class="sr-only">{t('git.commit.message')}</span>
    {#if given === null}
      <Textarea
        bind:ref={box}
        bind:value={() => repo.draft, (text) => (repo.draft = text)}
        bare
        minHeight={MESSAGE.min}
        maxHeight={most}
        placeholder={t('git.commit.message')}
        {onkeydown}
        data-git-message
      />
    {:else}
      <Textarea value={given} bare readonly minHeight={MESSAGE.min} maxHeight={most} data-git-message />
    {/if}
  </label>
  <div
    bind:this={foot}
    class="flex min-h-[calc(var(--space-row-card)+1px)] items-center gap-1 py-1 pr-card-in pl-1"
  >
    <span class="flex min-w-0 flex-1"><IdentityPicker {repo} anchor={card} /></span>
  </div>
</CardList>
{#if pickFailed}
  <p class="flex min-w-0 items-center gap-2 text-label text-error" role="alert" data-identity-failed>
    <span class="min-w-0 flex-1">
      {t('gitProfiles.picker.failed', { message: refusalText(t, pickFailed.error) })}
    </span>
    <Button variant="ghost" size="sm" onclick={() => void gitProfiles.again(repo)}>{t('ui.tryAgain')}</Button>
  </p>
{/if}
{#if repo.amend && repo.detail?.pushedHead}
  <p class="text-label text-attention" role="status">{t('git.commit.pushed')}</p>
{/if}
<!-- It always says what it does, its icon as when it can run; while it cannot, the reason is its
     tooltip, alone, without the keys (`why`: it keeps the focus, and says it to a screen reader too)
     and it shows as a button that is off. -->
<SplitButton
  icon={finishes
    ? GitMerge
    : repo.skipHooks
      ? ShieldOff
      : repo.pushes
        ? ArrowUpFromLine
        : GitCommitHorizontal}
  {label}
  note={repo.skipHooks && !busy && !done ? t('git.commit.noHooks') : undefined}
  {...waits}
  {busy}
  {done}
  tip={waits.why === undefined
    ? { text: repo.pushes ? then : into, note: repo.skipHooks ? t('git.commit.skipHooksTip') : undefined }
    : undefined}
  keys={waits.why === undefined ? keys : undefined}
  more={marks.length > 0 ? t('git.commit.optionsOn', { on: marks.join(', ') }) : t('git.commit.options')}
  marked={marks.length > 0}
  aria-keyshortcuts={isMac() ? 'Meta+Enter' : 'Control+Enter'}
  onclick={commit}
  data-measure="git-commit"
  data-git-commit
  {@attach keepsClear}
>
  {#snippet menu()}
    <Menu.Content side="top" align="end" width={324} label={t('git.commit.options')}>
      <Menu.Label>
        <span class="flex items-center justify-between gap-2">
          <span>{t('git.commit.button')}</span>
          <Keys {keys} size="sm" tone="inherit" aria-hidden="true" />
        </span>
      </Menu.Label>
      <Menu.Picks
        value={repo.pushes ? 'push' : 'commit'}
        onchange={(value) => (repo.pushes = value === 'push')}
      >
        <Menu.Pick value="commit" icon={GitCommitHorizontal} detail={into}>{t('git.commit.label')}</Menu.Pick>
        <Menu.Pick
          value="push"
          icon={ArrowUpFromLine}
          detail={then}
          why={detached ? t('git.why.noBranch') : undefined}
        >
          {remotes ? t('git.commit.commitPush') : t('git.commit.commitPublish')}
        </Menu.Pick>
      </Menu.Picks>
      <Menu.Divider />
      <Menu.Label>{t('git.commit.once')}</Menu.Label>
      <Menu.Toggle
        look="switch"
        stay
        icon={ShieldOff}
        iconAttention
        detail={t('git.commit.skipHooksAbout')}
        tip={t('git.commit.skipHooksTip')}
        checked={repo.skipHooks}
        onchange={(on) => (repo.skipHooks = on)}
      >
        {t('git.commit.skipHooks')}
      </Menu.Toggle>
      {#if repo.canAmend}
        <Menu.Toggle
          look="switch"
          stay
          icon={PenLine}
          detail={t('git.commit.replaces', { commit: repo.head?.oid?.slice(0, 7) ?? '' })}
          checked={repo.amend}
          onchange={(on) => (repo.amend = on)}
        >
          {t('git.commit.amendLast')}
        </Menu.Toggle>
      {/if}
    </Menu.Content>
  {/snippet}
</SplitButton>
