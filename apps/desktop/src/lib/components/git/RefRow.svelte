<script lang="ts">
  // One row of the refs: its name (the branch checked out bold, a check after it), and at the right
  // how many commits there are to push or pull, where it is checked out (the chats that work there,
  // as beside its pill in the graph), how a pull request stands, or how old a stash is; a branch in
  // Solo or hidden in the graph has that mark last. The mouse selects a ref as its button goes down.
  import { CutText, pressPick, Spinner, Tip } from '$lib/components/ui';
  import { Check, EyeOff, Focus, FolderGit2, Lock, Plus } from '$lib/components/ui/icons';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { WorktreeRef } from '$lib/git/api';
  import { minute } from '$lib/git/minute.svelte';
  import { worktreeName, type RefRow } from '$lib/git/refs';
  import { PR_STATES } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { cn } from '$lib/utils';
  import SyncCount from './SyncCount.svelte';
  import WorktreeChats from './WorktreeChats.svelte';

  interface Props {
    id: string | undefined;
    row: RefRow;
    /** The chats in the worktree the row is, or its branch is checked out in. */
    chats?: readonly SessionListItem[];
    /** The other worktree a local branch is checked out in. */
    elsewhere?: WorktreeRef | null;
    /** Its branch is in Solo, or hidden, in the graph. */
    focused?: 'solo' | 'hide' | null;
    selected: boolean;
    /** The keys are at it. */
    cursor: boolean;
    onclick: () => void;
    ondblclick: () => void;
    /** The host says merge requests (GitLab). */
    merges?: boolean;
  }

  let {
    id,
    row,
    chats = [],
    elsewhere = null,
    focused = null,
    selected,
    cursor,
    onclick,
    ondblclick,
    merges = false,
  }: Props = $props();
  const t = i18n.t;

  let current = $derived((row.kind === 'local' && row.branch.current) || row.kind === 'unborn');
  /** The rows that do something (RefsList's `acts`), and the one that waits for the requests. */
  const ACTS: ReadonlySet<RefRow['kind']> = new Set([
    'pr',
    'addRemote',
    'prsFailed',
    'prsSignIn',
    'prsLoading',
  ]);
  /**
   * A ref is selected as the mouse's button goes down, as a list's row is (`press-pick.ts`; a touch
   * and the keys on the click); a row that does something (opens a pull request, a dialog, a sign-in,
   * reads the requests again) does it on the click, as a button does.
   */
  let handlers = $derived(ACTS.has(row.kind) ? { onclick } : pressPick(onclick));
  /** It says why the pull requests are not there. */
  let warns = $derived(row.kind === 'prsFailed' || row.kind === 'prsSignIn');
  let state = $derived(row.kind === 'pr' ? PR_STATES[row.pr.state] : null);
  const TONES = { info: 'text-info', ok: 'text-ok', error: 'text-error', faint: 'text-faint' };
  // A stash's age goes on.
  $effect(() => {
    if (row.kind === 'stash') return minute.follow();
  });
</script>

<!-- Its list has the keys. -->
<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected={selected}
  class={cn(
    // As high and round as the side bar's rows, 8 px from the island's edges (2 into its group's
    // section), its words 8 px in: on the island's 16 px line, its marks ending 16 px from the
    // island's end. A double click checks out, and selects none of its words. Chosen, the chosen
    // plate, the one plate in the list; the branch checked out says so in its words, bold and marked,
    // as its pill in the graph; pressed, a well.
    'row flex min-h-[30px] min-w-0 items-center gap-2 rounded-sm px-2 text-row select-none row-press',
    selected ? 'row-chosen text-fg' : 'row-hover',
    current && 'font-semibold',
    !selected && !current && (warns ? 'text-error' : 'text-nav over:text-fg'),
    !selected && current && 'text-fg',
    // Alone in its group, as every spinner of a card stands: in the middle.
    row.kind === 'prsLoading' && 'justify-center text-faint',
  )}
  {...handlers}
  {ondblclick}
  data-ref-row={row.key}
  data-ref-current={current ? '' : undefined}
  data-cursor={cursor ? '' : undefined}
  data-measure="git-ref"
>
  {#if row.kind === 'addRemote'}
    <Plus size={14} class="shrink-0" />
    <CutText text={t('git.ref.addRemote')} class="flex-1" />
  {:else if row.kind === 'prsLoading'}
    <!-- Its group's name says what comes. -->
    <Spinner />
    <span class="sr-only">{t('git.pr.loading')}</span>
  {:else if row.kind === 'prsSignIn'}
    {@const words = t('git.pr.signIn', { host: visibleText(row.host) })}
    {#if row.scope}
      <Tip text={t(merges ? 'git.pr.scopeMerges' : 'git.pr.scopePulls')}>
        {#snippet children({ props })}
          <CutText {...props} text={words} class="flex-1" />
        {/snippet}
      </Tip>
    {:else}
      <CutText text={words} tip class="flex-1" />
    {/if}
  {:else if row.kind === 'prsFailed'}
    <Tip text={visibleText(row.message)}>
      {#snippet children({ props })}
        <CutText {...props} text={t('git.pr.unreadable')} class="flex-1" />
      {/snippet}
    </Tip>
  {:else if current}
    <span class="flex min-w-0 flex-1 items-center gap-1.5">
      <CutText text={visibleText(row.label)} tip class="flex-[0_1_auto]" />
      <span class="shrink-0" role="img" aria-label={t('ui.ref.current')} data-ref-checked-out>
        <Check size={12} />
      </span>
    </span>
  {:else}
    <CutText text={visibleText(row.label)} tip class="flex-1" />
  {/if}
  {#if row.kind === 'local'}
    {@const b = row.branch}
    {@const upstream = visibleText(b.upstream ?? '')}
    {#if b.gone}
      {@render note('git.ref.goneTip', 'git.ref.gone')}
    {/if}
    {#if row.push}
      {@const words = b.ahead ? t('git.refs.ahead', { n: b.ahead, upstream }) : t('git.ref.ahead')}
      {@render mark('push', b.ahead ?? 0, words)}
    {/if}
    {#if b.behind}
      {@render mark('pull', b.behind, t('git.refs.behind', { n: b.behind, upstream }))}
    {/if}
    {#if b.worktree !== null && chats.length > 0}
      <WorktreeChats {chats} />
    {:else if b.worktree !== null}
      {@const name = visibleText(elsewhere ? worktreeName(elsewhere) : b.worktree)}
      <Tip text={t('git.ref.inWorktree', { name, path: visibleText(b.worktree) })} lines>
        {#snippet children({ props })}
          <span {...props} role="img" aria-label={t('git.worktree')} class="shrink-0 text-faint">
            <FolderGit2 size={14} />
          </span>
        {/snippet}
      </Tip>
    {/if}
  {:else if row.kind === 'pr' && state}
    {#if row.upstream}<span class="shrink-0 text-label text-faint">{t('git.pr.upstream')}</span>{/if}
    <span class={cn('shrink-0 text-label', TONES[state.tone])}>{t(state.text)}</span>
  {:else if row.kind === 'stash'}
    <!-- How old it is, quietly: two stashes with the same message are told apart. -->
    <Tip text={fullTime(row.stash.at)}>
      {#snippet children({ props })}
        <span {...props} class="shrink-0 text-label text-faint tabular-nums" data-ref-age>
          {shortAge(row.stash.at, minute.now)}
        </span>
      {/snippet}
    </Tip>
  {:else if row.kind === 'worktree'}
    {#if row.worktree.missing}
      <span class="shrink-0 text-label text-faint">{t('git.ref.missing')}</span>
    {:else if row.worktree.locked}
      <Tip text={t('git.ref.locked')}>
        {#snippet children({ props })}
          <span {...props} role="img" aria-label={t('git.ref.locked')} class="shrink-0 text-faint">
            <Lock size={14} />
          </span>
        {/snippet}
      </Tip>
    {/if}
    {#if chats.length > 0}<WorktreeChats {chats} />{/if}
  {/if}
  {#if focused}
    {@const words = t(focused === 'solo' ? 'git.ref.soloed' : 'git.ref.hidden')}
    {@const Mark = focused === 'solo' ? Focus : EyeOff}
    <Tip text={words}>
      {#snippet children({ props })}
        <span {...props} role="img" aria-label={words} class="shrink-0 text-muted" data-ref-focus={focused}>
          <Mark size={14} />
        </span>
      {/snippet}
    </Tip>
  {/if}
</div>

{#snippet mark(way: 'push' | 'pull', n: number, label: string)}
  <Tip text={label}>
    {#snippet children({ props })}
      <SyncCount {...props} {way} {n} role="img" aria-label={label} class="text-label" />
    {/snippet}
  </Tip>
{/snippet}

{#snippet note(tip: 'git.ref.goneTip', text: 'git.ref.gone')}
  <Tip text={t(tip)}>
    {#snippet children({ props })}
      <span {...props} class="shrink-0 text-label text-faint">{t(text)}</span>
    {/snippet}
  </Tip>
{/snippet}

<style>
  /* The list has the focus of the keys, the row the ring; on the chosen plate it takes the rim's own
     pixel, one line round it. */
  :global(:root[data-keys] [role='listbox']:focus-visible) .row[data-cursor] {
    outline: 1px solid var(--focus);
    outline-offset: -2px;
  }
  :global(:root[data-glass][data-keys] [role='listbox']:focus-visible)
    .row[data-cursor][aria-selected='true'] {
    outline-offset: -1px;
  }
</style>
