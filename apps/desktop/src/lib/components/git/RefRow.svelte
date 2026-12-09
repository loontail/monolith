<script lang="ts">
  // One row of the refs: its name (the branch checked out bold, a check after it), and at the right
  // how many commits there are to push or pull, where it is checked out (the chats that work there,
  // as beside its pill in the graph), how a pull request stands, or how old a stash is; a branch in
  // Solo or hidden in the graph has that mark last, a hidden one's name muted. The mouse selects a
  // ref as its button goes down. A branch's row has its Solo and Hide switches (`onsolo`, `onhide`)
  // over its end under the pointer and the keys: what stands there gives way unseen and its words
  // fade before them where they reach that far; at rest they are clipped away whole. They are the
  // pointer's: the keys have Space and Shift+Space in the list, which their tooltips say.
  import { CutText, FADE_PX, fadeUnder, pressPick, Spinner, Tip } from '$lib/components/ui';
  import { Check, EyeOff, Focus, FolderGit2, Lock, Plus } from '$lib/components/ui/icons';
  import { capsOf } from '$lib/keys/chord';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { WorktreeRef } from '$lib/git/api';
  import { minute } from '$lib/git/minute.svelte';
  import { worktreeName, type RefRow } from '$lib/git/refs';
  import { PR_STATES } from '$lib/git/words';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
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
    /** Its branch's Solo switch pressed (a branch's row only). */
    onsolo?: () => void;
    /** Its branch's Hide switch pressed. */
    onhide?: () => void;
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
    onsolo,
    onhide,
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
  const TONES = { info: 'text-info', ok: 'text-ok', error: 'text-error', faint: 'text-muted' };
  /** The switches over its end: a branch's row has them. */
  let switches = $derived(onsolo !== undefined && onhide !== undefined);
  /** Their keys in the list, as their tooltips say them. */
  const SOLO_KEYS = capsOf({ ctrl: false, alt: false, shift: false, code: 'Space' });
  const HIDE_KEYS = capsOf({ ctrl: false, alt: false, shift: true, code: 'Space' });
  /**
   * How far the switches reach over its words and marks, px: two of 24, 2 apart, 4 from the row's
   * end, over what ends 8 before it (`px-2`).
   */
  const OVER = 4 + 24 + 2 + 24 - 8;
  /** Whether its words end before the switches' fade, as the pointer or the keys come (`fadeUnder`). */
  const fades = fadeUnder((el) => {
    const body = el.querySelector<HTMLElement>('[data-ref-body]');
    const over = el.querySelector('[data-ref-switches]');
    if (!body || !over) return null;
    return { mark: body, limit: over.getBoundingClientRect().left - FADE_PX, over };
  });
  /**
   * Where the switches show: under the pointer, and on the row the keys are at while its list has
   * their focus; at rest clipped away whole (a screen reader's tree has them hidden).
   */
  const SHOWN =
    '[clip-path:inset(50%)] group-hover/ref:[clip-path:none] [:root[data-keys]_[role=listbox]:focus-visible_[data-cursor]_&]:[clip-path:none]';
  /** What stands at the end gives way to them, the words fade before them unless they end short. */
  const FADE =
    'not-data-over-clear:group-hover/ref:fade-under not-data-over-clear:[:root[data-keys]_[role=listbox]:focus-visible_[data-cursor]_&]:fade-under';
  /** A switch's press is its own: the row is not chosen, and the focus stays in the list. */
  const own = (event: PointerEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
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
    'row group/ref relative flex min-h-[30px] min-w-0 items-center rounded-sm px-2 text-row select-none row-press',
    selected ? 'row-chosen text-fg' : 'row-hover',
    current && 'font-semibold',
    !selected && !current && (warns ? 'text-error' : focused === 'hide' ? 'text-muted' : 'text-fg'),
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
  {@attach switches && fades}
>
  <span
    class={cn(
      'flex min-w-0 flex-1 items-center gap-2',
      switches && FADE,
      row.kind === 'prsLoading' && 'justify-center',
    )}
    style:--over={switches ? `${OVER}px` : undefined}
    data-ref-body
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
      {#if row.upstream}<span class="shrink-0 text-label text-muted">{t('git.pr.upstream')}</span>{/if}
      <span class={cn('shrink-0 text-label', TONES[state.tone])}>{t(state.text)}</span>
    {:else if row.kind === 'stash'}
      <!-- How old it is, quietly: two stashes with the same message are told apart. -->
      <Tip text={fullTime(row.stash.at)}>
        {#snippet children({ props })}
          <span {...props} class="shrink-0 text-label text-muted tabular-nums" data-ref-age>
            {shortAge(row.stash.at, minute.now)}
          </span>
        {/snippet}
      </Tip>
    {:else if row.kind === 'worktree'}
      {#if row.worktree.missing}
        <span class="shrink-0 text-label text-muted">{t('git.ref.missing')}</span>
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
          <span
            {...props}
            role="img"
            aria-label={words}
            class={cn('shrink-0', focused === 'solo' ? 'text-accent-text' : 'text-muted')}
            data-ref-focus={focused}
          >
            <Mark size={14} />
          </span>
        {/snippet}
      </Tip>
    {/if}
  </span>
  {#if switches}
    <!-- The pointer's: the list's keys are Space and Shift+Space, which their tooltips say. No
         control of their own inside an option, so out of the tree a screen reader reads. -->
    <span
      class={cn('absolute inset-y-0 right-1 flex items-center gap-0.5', SHOWN)}
      aria-hidden="true"
      data-ref-switches
    >
      {@render toggle(
        'solo',
        Focus,
        focused === 'solo' ? 'git.solo.remove' : 'git.solo.solo',
        SOLO_KEYS,
        onsolo,
      )}
      {@render toggle(
        'hide',
        EyeOff,
        focused === 'hide' ? 'git.solo.show' : 'git.solo.hide',
        HIDE_KEYS,
        onhide,
      )}
    </span>
  {/if}
</div>

<!-- A switch: 24 square, 6 round, its icon muted until the pointer is on it; on, the selected ground
     and the text's colour; pressed, it goes into itself as every control does (`data-press`). -->
{#snippet toggle(
  which: 'solo' | 'hide',
  Icon: typeof Focus,
  label: MessageKey,
  keys: readonly string[],
  run: (() => void) | undefined,
)}
  {@const on = focused === which}
  <Tip text={t(label)} {keys} names>
    {#snippet children({ props })}
      <span
        {...props}
        class={cn(
          'grid size-6 place-items-center rounded-sm transition-colors down:veil-pressed',
          on ? 'bg-selected text-fg' : 'text-muted over:bg-hover over:text-fg',
        )}
        onpointerdown={own}
        onclick={(event) => {
          event.stopPropagation();
          run?.();
        }}
        data-press
        data-ref-switch={which}
        data-on={on ? '' : undefined}
      >
        <Icon size={16} />
      </span>
    {/snippet}
  </Tip>
{/snippet}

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
      <span {...props} class="shrink-0 text-label text-muted">{t(text)}</span>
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
