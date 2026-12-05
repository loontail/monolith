<script lang="ts">
  // Find in the Git tab: a window of its own, the floating plate of tools (10 round) 8 px from the
  // top and the right of the graph's rows, under the table's head; it moves nothing (the rows have
  // room above them while it stands, `GraphView`). Its fields and buttons of 30 stand 2 px in and are
  // 8 round, in two rows. Above, the text field (the messages, hashes and authors, as typed; Aa and
  // .*), then where the selected commit is among those kept, the previous and the next (off while
  // nothing filters) and × that closes it with everything it filters by. Below, a chip for each
  // filter (Author, Date, Branch, which is Solo), each with the menu that sets it, and Clear; at the
  // row's end Only matches (the rest hidden, a row for each run of it, instead of standing grey
  // beside what it keeps). 416 wide, Only matches its eye alone; over a wide graph (`wide`) 480,
  // Only matches in words; over a graph too narrow for the field and the steps in a row (`narrow`),
  // three rows: the steps under the field, Clear at that row's start, so it keeps its height as
  // Clear comes and goes. It comes as the other overlays do, growing out of its corner nearest the
  // head's Find (top right), which stays where it stands. It stays while the graph is clicked, and
  // the graph follows at once; the wheel over it scrolls the rows under it. It holds no keys of the
  // graph's: Enter and Shift+Enter in the field go to the next and the previous, Esc closes it and
  // gives the focus back to where it was before it last came into the window (else to the rows).
  import { onMount, tick, untrack } from 'svelte';
  import {
    Button,
    ErrorState,
    FieldToggle,
    IconButton,
    Pressable,
    SearchField,
    Tip,
  } from '$lib/components/ui';
  import { ChevronDown, ChevronUp, Eye, EyeOff, X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { NO_CONDITIONS } from '$lib/git/find';
  import { ROW } from '$lib/git/graph/paths';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { scrollsForUser } from '$lib/scrollbars';
  import FindAuthors from './FindAuthors.svelte';
  import FindBranches from './FindBranches.svelte';
  import FindChip from './FindChip.svelte';
  import FindWhen from './FindWhen.svelte';
  import { branchWords, countWords, namesWords, whenChip } from './words';

  let {
    projectId,
    repo,
    wide = false,
    narrow = false,
    rows,
    height = $bindable(0),
  }: {
    projectId: string;
    repo: RepoState;
    /** Over a wide graph: 480 instead of 416, Only matches in words. */
    wide?: boolean;
    /** Over a graph too narrow for the field and the steps in one row: the steps under it, Clear first. */
    narrow?: boolean;
    /** The rows' scroll box it stands over: the wheel over it scrolls them. */
    rows?: HTMLElement;
    /** Its own height, px: what it covers of the rows' top. */
    height?: number;
  } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let c = $derived(find.conditions);
  let name = $derived(git.nameOf(projectId, repo.view));
  let root = $state<HTMLElement | null>(null);
  let field = $state<HTMLInputElement | null>(null);
  let selected = $derived(repo.selection.kind === 'commit' ? repo.selection.id : null);
  let count = $derived(countWords(find, selected));
  /** The previous and the next: of what Find keeps, or of the branches in Solo. */
  let steps = $derived(find.lit !== null || repo.focus?.mode === 'solo');
  let nothing = $derived(find.lit !== null && find.lit.size === 0);
  /** Nothing to clear. */
  let clean = $derived(JSON.stringify(c) === JSON.stringify(NO_CONDITIONS) && repo.focus === null);
  /** Branch's tooltip: what Solo is while none is chosen, every name where the chip shows one. */
  let branchTip = $derived(
    repo.focus === null
      ? t('git.find.branchTip')
      : repo.focus.names.length > 1
        ? branchWords(repo.focus, true)
        : '',
  );
  /** The Date chip's menu: a rolling time picked closes it; days picked keep it open. */
  let date = $state(false);

  /**
   * What had the focus when it opened, or when the focus last came into it from elsewhere in the
   * page (not from a menu of its chips): Esc and × give it back. A row's is the rows' list's.
   */
  let before: HTMLElement | null = null;
  const keep = (from: Element | null) => {
    if (from instanceof HTMLElement && from !== document.body)
      before = from.closest<HTMLElement>('[data-git-rows]') ?? from;
  };
  onMount(() => keep(document.activeElement));
  function onfocusin(event: FocusEvent) {
    const from = event.relatedTarget;
    if (from instanceof Element && !root?.contains(from) && !from.closest('[data-overlay]')) keep(from);
  }

  /** The wheel over it scrolls the rows under it, as if it were not there; with Ctrl it zooms. */
  function passWheel(plate: HTMLElement) {
    const wheel = (event: WheelEvent) => {
      if (!rows || event.ctrlKey || event.deltaY === 0) return;
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? ROW
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? rows.clientHeight
            : 1;
      scrollsForUser(rows);
      rows.scrollBy({ top: event.deltaY * unit });
    };
    plate.addEventListener('wheel', wheel, { passive: true });
    return () => plate.removeEventListener('wheel', wheel);
  }

  // Ctrl+F, the toolbar's Find, the refs' Search commits: the text field takes the focus.
  $effect(() => {
    if (!find.wantsFocus || !field) return;
    untrack(() => {
      find.wantsFocus = false;
      void tick().then(() => {
        field?.focus();
        field?.select();
      });
    });
  });

  /** The focus goes back where it was, if that is still there; else to the graph's rows. */
  function giveBack() {
    const back =
      before?.isConnected && !before.closest('[inert]') && !root?.contains(before)
        ? before
        : document.querySelector<HTMLElement>('[data-git-rows]');
    back?.focus({ preventScroll: true });
  }

  function close() {
    find.close();
    giveBack();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function onfieldkey(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    find.step(event.shiftKey ? -1 : 1);
  }
</script>

{#snippet clearing(where: string | undefined)}
  <Button variant="ghost" size="strip" class={where} onclick={() => find.clear()} data-find-clear>
    {t('git.find.clear')}
  </Button>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc of every control in it) -->
<div
  bind:this={root}
  bind:offsetHeight={height}
  {@attach passWheel}
  class={[
    'absolute top-2 right-2 z-float flex max-w-[calc(100%-16px)] flex-col gap-0.5 rounded-pop border border-line-strong surface-card p-px shadow-float frost-plate glass:p-0.5',
    'origin-top-right animate-in fade-in-0 zoom-in-[0.97]',
    wide ? 'w-[480px]' : 'w-[416px]',
  ]}
  role="search"
  aria-label={t('git.find.title', { repo: visibleText(name) })}
  {onkeydown}
  {onfocusin}
  data-measure="git-find"
  data-find-window
>
  <!-- The field keeps 180 px at least: in a narrower graph the steps go under it, at its end, Clear
       at that row's start. -->
  <div class="flex min-w-0 flex-wrap items-center gap-0.5" data-find-top>
    <SearchField
      bind:ref={field}
      bind:value={() => c.text, (text) => find.set({ text })}
      placeholder={t('git.find.text')}
      busy={find.busy}
      class={narrow ? 'basis-full' : 'min-w-[180px] flex-1'}
      onkeydown={onfieldkey}
      data-find-text
    >
      {#snippet toggles()}
        <FieldToggle
          pressed={c.cased}
          text="Aa"
          label={t('git.find.case')}
          onchange={(cased) => find.set({ cased })}
        />
        <FieldToggle
          pressed={c.regex}
          text=".*"
          label={t('git.find.regex')}
          onchange={(regex) => find.set({ regex })}
        />
      {/snippet}
    </SearchField>
    <span
      class={['flex shrink-0 items-center gap-0.5', narrow ? 'basis-full justify-end' : 'ml-auto']}
      data-find-steps
    >
      {#if narrow && !clean}{@render clearing('mr-auto')}{/if}
      <!-- As wide for "Reading…" as for "2 of 5": the steps keep their place as it counts. -->
      <span
        class="min-w-[44px] px-1 text-center text-label whitespace-nowrap text-muted tabular-nums"
        role="status"
        data-find-count
      >
        {count}
      </span>
      <IconButton
        label={t('git.find.previous')}
        keys={['Shift', 'Enter']}
        icon={ChevronUp}
        disabled={!steps || nothing}
        onclick={() => find.step(-1)}
        data-find-previous
      />
      <IconButton
        label={t('git.find.next')}
        keys={['Enter']}
        icon={ChevronDown}
        disabled={!steps || nothing}
        onclick={() => find.step(1)}
        data-find-next
      />
      <IconButton label={t('git.find.close')} keys={['Esc']} icon={X} onclick={close} data-find-close />
    </span>
  </div>
  <!-- The chips at the start, Only matches at the end; chips that have no room go on under them. -->
  <div class="flex min-w-0 items-start gap-0.5" data-find-row>
    <div
      class="flex min-w-0 flex-1 flex-wrap items-center gap-0.5"
      role="group"
      aria-label={t('git.find.filters')}
    >
      <!-- A chip's tooltip says what it does not: the names "Kim +2" leaves out, what Branch is. -->
      <FindChip
        id="author"
        label={t('git.find.author')}
        tip={c.authors.length > 1 ? c.authors.map((a) => visibleText(a.name)).join(', ') : ''}
        value={namesWords(c.authors.map((a) => a.name))}
        onclear={() => find.set({ authors: [] })}
      >
        <FindAuthors {repo} />
      </FindChip>
      <FindChip
        id="date"
        label={t('git.find.date')}
        value={c.when.kind === 'any' ? '' : whenChip(c.when)}
        width="content"
        bind:open={date}
        onclear={() => find.set({ when: { kind: 'any' } })}
      >
        <FindWhen {repo} ondone={() => (date = false)} />
      </FindChip>
      <FindChip
        id="branch"
        label={t('git.find.branch')}
        tip={branchTip}
        value={repo.focus ? branchWords(repo.focus) : ''}
        onclear={() => (repo.focus = null)}
      >
        <FindBranches {repo} />
      </FindChip>
      {#if !narrow && !clean}{@render clearing(undefined)}{/if}
    </div>
    <!-- A chip of its own: its words 10 px in, 6 from its eye; in the narrower window its eye alone in a
         square, so that the chips keep the row. -->
    <Tip text={t('git.find.onlyTip')}>
      {#snippet children({ props })}
        <Pressable
          {...props}
          pressed={find.hide}
          class={[
            'only inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-md border text-label whitespace-nowrap transition-colors glass-chip',
            wide ? 'px-[9px] glass:px-2.5' : 'px-[7px] glass:px-2',
            find.hide
              ? 'border-line-strong bg-selected text-fg glass-chip-on forced-colors:border-[Highlight]'
              : 'border-line text-muted over:border-line-strong over:text-fg',
          ]}
          onclick={() => (find.hide = !find.hide)}
          data-find-only
        >
          {#if find.hide}<EyeOff size={14} class="shrink-0" />{:else}<Eye size={14} class="shrink-0" />{/if}
          <!-- Its eye alone, the tooltip says what it is. -->
          <span class={wide ? undefined : 'sr-only'}>{t('git.find.only')}</span>
        </Pressable>
      {/snippet}
    </Tip>
  </div>
  {#if find.error}
    <div class="px-2 py-1">
      <ErrorState scale="row" text={t('git.find.failed', { reason: find.error.message })} />
    </div>
  {/if}
</div>
