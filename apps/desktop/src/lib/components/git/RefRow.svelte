<script lang="ts" module>
  import { Branch, Cloud, FolderGit2, GitPullRequest, Stash, Tag } from '@monolith/design-system/icons';
  import type { IconComponent } from '@monolith/design-system';
  import type { GroupId } from '$lib/git/refs';

  /** Each group's icon: its tab in the Filters popover's rail, and its rows' when nothing marks them. */
  export const GROUP_ICONS: Readonly<Record<GroupId, IconComponent>> = {
    local: Branch,
    remote: Cloud,
    prs: GitPullRequest,
    worktrees: FolderGit2,
    stashes: Stash,
    tags: Tag,
  };
</script>

<script lang="ts">
  // One row of the refs, a menu's row (30 high, its words 10 in, 6 round): a column of 16 at its start,
  // then its name, then what it says more, quietly. The column says how the row stands: the branch
  // checked out a check (its name bold, as its pill in the graph), one in Solo its mark, a hidden one
  // the shut eye; else what kind of ref it is, faint. A hidden branch, and one out of the graph while
  // others are in Solo (`out`), have their names faint; the row that adds a remote is muted until lit. A remote's branch under its remote's heading
  // is its name alone (`bare`), elsewhere with its remote's name before it, muted; what is typed is
  // bold where it stands in the name (`hit`). After the name how many commits there are to push or
  // pull, where it is checked out (the chats that work there, as beside its pill in the graph), how a
  // pull request stands, how old a stash is. The mouse selects a ref as its button goes down; the
  // selected one has the selected ground, flat, as a pick list's. A branch's row has its Solo and
  // Show/Hide switches over its end under the pointer and the keys: what stands there gives way
  // unseen and its words fade before them where they reach that far; at rest they are clipped away
  // whole and take no room. They are the pointer's: the keys have Space and Shift+Space in the list,
  // which their tooltips say.
  import { CutParts, CutText, FADE_PX, fadeUnder, pressPick, Spinner, Tip } from '@monolith/design-system';
  import { Check, Eye, EyeOff, Focus, Lock, Plus } from '@monolith/design-system/icons';
  import { capsOf } from '$lib/keys/chord';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { WorktreeRef } from '$lib/git/api';
  import { minute } from '$lib/git/minute.svelte';
  import { nameParts, worktreeName, type RefRow } from '$lib/git/refs';
  import { PR_STATES } from '$lib/git/words';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { cn } from '@monolith/design-system/utils';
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
    /** Other branches are in Solo and this one is not: the graph leaves it out. */
    out?: boolean;
    /** A remote's branch under its remote's heading: its name without the remote's. */
    bare?: boolean;
    /** Where what is typed stands in its label. */
    hit?: readonly (readonly [number, number])[];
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
    out = false,
    bare = false,
    hit = [],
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
  /** Faint words: a hidden branch, one the graph leaves out. */
  let quiet = $derived(focused === 'hide' || (out && focused === null));
  let state = $derived(row.kind === 'pr' ? PR_STATES[row.pr.state] : null);
  const TONES = { info: 'text-info', ok: 'text-ok', error: 'text-error', faint: 'text-muted' };

  /** The group a row is of: the icon at its start where nothing marks it. */
  const GROUP_OF: Readonly<Record<RefRow['kind'], GroupId>> = {
    local: 'local',
    unborn: 'local',
    remote: 'remote',
    addRemote: 'remote',
    prsLoading: 'prs',
    prsFailed: 'prs',
    prsSignIn: 'prs',
    pr: 'prs',
    worktree: 'worktrees',
    stash: 'stashes',
    tag: 'tags',
  };
  let Kind = $derived(GROUP_ICONS[GROUP_OF[row.kind]]);

  /**
   * Its name in parts: a remote's name before its branch's muted (none under its heading), what is
   * typed bold where it stands.
   */
  let parts = $derived.by(() => {
    const lead = row.kind === 'remote' ? row.remote.length + 1 : 0;
    return nameParts(row.label, hit, lead, bare ? lead : 0).map((part) => {
      const look = cn(part.muted && 'text-muted', part.hit && 'font-semibold');
      return { text: visibleText(part.text), ...(look ? { class: look } : {}) };
    });
  });
  let plain = $derived(parts.length === 1 && parts[0]?.class === undefined ? (parts[0]?.text ?? '') : null);

  /** The switches over its end: a branch's row has them. */
  let switches = $derived(onsolo !== undefined && onhide !== undefined);
  /** Their keys in the list, as their tooltips say them. */
  const SOLO_KEYS = capsOf({ ctrl: false, alt: false, shift: false, code: 'Space' });
  const HIDE_KEYS = capsOf({ ctrl: false, alt: false, shift: true, code: 'Space' });
  /**
   * How far the switches reach over its words and marks, px: two of 24, 2 apart, 4 from the row's
   * end, over what ends 8 before it (`pe-row-end`).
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
  aria-label={row.kind === 'remote' && bare ? visibleText(row.label) : undefined}
  class={cn(
    // A menu's row: 30 high, 6 round in the popover's 14 less its 8, its words 10 in, 10 after the
    // column at its start. A double click checks out, and selects none of its words. Selected, the
    // selected ground, flat; under the pointer the hover's; pressed, it goes into itself as every
    // row of a list does.
    'row group/ref relative flex min-h-row min-w-0 items-center gap-icon rounded-sm ps-row-x pe-row-end py-0.5 text-base select-none',
    selected ? 'bg-selected' : 'hover:bg-hover',
    'row-press',
    current && 'font-semibold',
    warns
      ? 'text-error'
      : row.kind === 'addRemote'
        ? 'text-muted hover:text-fg'
        : quiet
          ? 'text-faint'
          : 'text-fg',
  )}
  {...handlers}
  {ondblclick}
  data-ref-row={row.key}
  data-ref-current={current ? '' : undefined}
  data-ref-out={out && focused === null ? '' : undefined}
  data-cursor={cursor ? '' : undefined}
  data-measure="git-ref"
  {@attach switches && fades}
>
  <!-- How it stands, else what it is. -->
  <span
    class={cn(
      'grid size-4 shrink-0 place-items-center',
      focused === 'solo' || current
        ? 'text-fg'
        : focused === 'hide' || warns || row.kind === 'addRemote' || row.kind === 'prsLoading'
          ? undefined
          : 'text-faint',
    )}
    data-ref-lead={focused ?? (current ? 'current' : row.kind)}
  >
    {#if row.kind === 'prsLoading'}
      <Spinner />
    {:else if row.kind === 'addRemote'}
      <Plus size={16} />
    {:else if focused}
      {@const words = t(focused === 'solo' ? 'git.ref.soloed' : 'git.ref.hidden')}
      <Tip text={words}>
        {#snippet children({ props })}
          <span
            {...props}
            role="img"
            aria-label={words}
            class="grid place-items-center"
            data-ref-focus={focused}
          >
            {#if focused === 'solo'}<Focus size={16} />{:else}<EyeOff size={16} />{/if}
          </span>
        {/snippet}
      </Tip>
    {:else if current}
      <span role="img" aria-label={t('ui.ref.current')} class="grid place-items-center" data-ref-checked-out>
        <Check size={16} />
      </span>
    {:else}
      <Kind size={16} />
    {/if}
  </span>
  <span
    class={cn('flex min-w-0 flex-1 items-center gap-2', switches && FADE)}
    style:--over={switches ? `${OVER}px` : undefined}
    data-ref-body
  >
    {#if row.kind === 'addRemote'}
      <CutText text={t('git.ref.newRemote')} class="flex-1" />
    {:else if row.kind === 'prsLoading'}
      <CutText text={t('git.pr.loading')} class="flex-1 text-muted" />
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
    {:else if plain !== null}
      <CutText text={plain} tip class="flex-1" />
    {:else}
      <CutParts {parts} tip class="flex-1" />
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
  </span>
  {#if switches}
    <!-- The pointer's: the list's keys are Space and Shift+Space, which their tooltips say. No
         control of their own inside an option, so out of the tree a screen reader reads. -->
    <span
      class={cn('absolute inset-y-0 right-1 flex items-center gap-0.5 font-normal', SHOWN)}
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
        focused === 'hide' ? EyeOff : Eye,
        focused === 'hide' ? 'git.solo.show' : 'git.solo.hide',
        HIDE_KEYS,
        onhide,
      )}
    </span>
  {/if}
</div>

<!-- A switch: 24 square, 6 round, its icon muted until the pointer is on it; on, the selected ground
     and the text's colour (Hide's eye then shut: the branch is hidden); pressed, it goes into itself
     as every control does (`data-press`). -->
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
      <SyncCount {...props} {way} {n} role="img" aria-label={label} class="text-label font-normal" />
    {/snippet}
  </Tip>
{/snippet}

{#snippet note(tip: 'git.ref.goneTip', text: 'git.ref.gone')}
  <Tip text={t(tip)}>
    {#snippet children({ props })}
      <span {...props} class="shrink-0 text-label font-normal text-muted">{t(text)}</span>
    {/snippet}
  </Tip>
{/snippet}

<style>
  /* The list has the focus of the keys, the row the ring. */
  :global(:root[data-keys] [role='listbox']:focus-visible) .row[data-cursor] {
    outline: 1px solid var(--focus);
    outline-offset: -1px;
  }
</style>
