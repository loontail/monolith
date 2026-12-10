<script lang="ts">
  // Find in the Git tab: a popup over the graph's rows, as VS Code's find widget is, never a part of
  // the table: a plate lifted over them (`frost-lifted`: a step off every tone a row takes, chosen or
  // lit, its rim lit along its top and a deep shadow; 10 round) standing 4 px under the column heads'
  // line and 6 px in from the rows' right edge, where the head's Find button ends, as high as a row.
  // It moves none of the rows, nor paints over one: it floats over them (the list has room above its
  // first row while it stands, `GraphView`, which brings a match it steps to out from under it), and
  // the wheel over it scrolls them. One row, everything in it 24 high, 4 px in from its edges on
  // every side and 2 apart: the text field (6 round), where the selected commit is among those kept
  // at its end before Aa and .* (20, 4 round, 2 px into it); the previous and the next (off while
  // nothing filters); Filters, whose menu sets Author, Date, Branch (Solo) and Only matches and
  // clears them; × that closes it with everything it filters by. What is on (Aa, .*, Filters while a
  // filter is set) has the tint of the ink and its ring, which the pointer never gives. 420 wide, as
  // VS Code's; over a graph too narrow for that and its 6 px on each side, as wide as the graph less
  // them; where even its field has too little room for its words beside the count and the toggles
  // (`narrow`), Aa and .* are the first rows of the Filters menu, its button lit while one is on. Its
  // field's words are the long ones where they fit beside the count, else "Find". It comes and goes
  // as a menu does, growing out of its corner nearest the head's Find (top right) and fading, in
  // 120 ms. It stays while the graph is clicked, and the graph follows at once. Keys: Enter and
  // Shift+Enter in the field go to the next and the previous (F3 and Shift+F3 in the whole tab,
  // GitTab), Alt+C and Alt+R (⌥⌘C and ⌥⌘R on macOS) switch Aa and .*, in it and in its Filters menu,
  // Esc closes it and gives the focus back to where it was before it last came into the window (else
  // to the rows).
  import { onMount, tick, untrack } from 'svelte';
  import type { TransitionConfig } from 'svelte/transition';
  import { ErrorState, FieldToggle, IconButton, Input, Popover, Tip } from '$lib/components/ui';
  import {
    ArrowDown,
    ArrowUp,
    Branch,
    Calendar,
    CaseSensitive,
    Eraser,
    EyeOff,
    ListFilter,
    Regex,
    User,
    X,
  } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { ROW } from '$lib/git/graph/paths';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { capsOf } from '$lib/keys/chord';
  import { ease, easeExit, outMs } from '$lib/motion';
  import { isMac } from '$lib/platform';
  import { scrollsForUser } from '$lib/scrollbars';
  import { POP_WIDTH } from '$lib/sizes';
  import FindAuthors from './FindAuthors.svelte';
  import FindBranches from './FindBranches.svelte';
  import FindChip from './FindChip.svelte';
  import FindWhen from './FindWhen.svelte';
  import { branchWords, countWords, figure, filtersWords, namesWords, whenChip } from './words';

  let {
    projectId,
    repo,
    narrow = false,
    rows,
    height = $bindable(0),
  }: {
    projectId: string;
    repo: RepoState;
    /** Over a graph too narrow for the field's words beside the count, Aa and .*: those in Filters. */
    narrow?: boolean;
    /** The rows' scroll box it stands over: the wheel over it scrolls them. */
    rows?: HTMLElement;
    /** Its own height, px: how far down over the rows it reaches, under its 6 px. */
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
  /**
   * The count's place: as wide as the longest it says of the same total ("5 of 5" for "2 of 5", "5
   * found"), so nothing in the field moves as it steps, and wider only for other words.
   */
  let longest = $derived(
    count === '' || find.matched === null || find.count === 0
      ? []
      : [
          t('git.find.count', { n: figure(find.count), total: figure(find.count) }),
          t('git.find.found', { n: figure(find.count) }),
        ],
  );
  /** The previous and the next: of what Find keeps, or of the branches in Solo. */
  let steps = $derived(find.lit !== null || repo.focus?.mode === 'solo');
  let nothing = $derived(find.lit !== null && find.lit.size === 0);
  /** A filter is set: Author, Date, Branch, or Only matches is on. */
  let filtered = $derived(c.authors.length > 0 || c.when.kind !== 'any' || repo.focus !== null || find.hide);
  /** What the Filters menu has on: its filters, and (narrow) Aa and .*, which stand in it then. */
  let latched = $derived(filtered || (narrow && (c.cased || c.regex)));
  let latchedWords = $derived(
    [
      filtersWords(c, repo.focus, find.hide),
      narrow && c.cased ? t('git.find.case') : '',
      narrow && c.regex ? t('git.find.regex') : '',
    ]
      .filter((words) => words !== '')
      .join(' · '),
  );
  /** Branch's tooltip: what Solo is while none is chosen, every name where the row shows one. */
  let branchTip = $derived(
    repo.focus === null
      ? t('git.find.branchTip')
      : repo.focus.names.length > 1
        ? branchWords(repo.focus, true)
        : '',
  );
  /** The Filters menu is open. */
  let filters = $state(false);
  /** The Date row's menu: a rolling time picked closes it; days picked keep it open. */
  let date = $state(false);

  /** Alt+C and Alt+R, as VS Code has them: ⌥⌘C and ⌥⌘R on macOS, where ⌥ alone types a letter. */
  const chord = (code: string) => ({ ctrl: isMac(), alt: true, shift: false, code });
  const toggleKeys = (event: KeyboardEvent, code: string) =>
    event.code === code &&
    event.altKey &&
    !event.shiftKey &&
    (isMac() ? event.metaKey && !event.ctrlKey : !event.ctrlKey && !event.metaKey);
  /** Aa and .*: what each switches, its icon, its name and its keys. */
  let switches = $derived([
    { id: 'case', on: c.cased, icon: CaseSensitive, label: t('git.find.case'), keys: capsOf(chord('KeyC')) },
    { id: 'regex', on: c.regex, icon: Regex, label: t('git.find.regex'), keys: capsOf(chord('KeyR')) },
  ]);
  const flip = (id: string, on: boolean) => find.set(id === 'case' ? { cased: on } : { regex: on });

  /**
   * The field's words: the long ones while they fit beside what stands at its end (the count, Aa and
   * .*), else the short one.
   */
  let longWords = $state(0);
  let room = $state(0);
  $effect(() => {
    const input = field;
    if (!input || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(() => (room = input.clientWidth));
    sizes.observe(input);
    return () => sizes.disconnect();
  });
  let placeholder = $derived(
    room > 0 && longWords > 0 && room < longWords ? t('git.find.tool') : t('git.find.text'),
  );

  /**
   * What had the focus when it opened, or when the focus last came into it from elsewhere in the
   * page (not from a menu of its filters): Esc and × give it back. A row's is the rows' list's.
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

  /**
   * It grows out of its top right corner and fades, in the short time of what goes; and goes so,
   * accelerating. Going it is no window any more: nothing takes the focus or a click in it, and a
   * window opened meanwhile is the one there is; called back before it is gone, it is one again.
   */
  function pop(node: Element, { going }: { going: boolean }): TransitionConfig {
    return {
      duration: outMs(),
      easing: going ? easeExit : ease,
      css: (at) => {
        node.toggleAttribute('inert', going);
        node.toggleAttribute('data-find-window', !going);
        return `opacity: ${at}; scale: ${0.97 + 0.03 * at}`;
      },
    };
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

  /** Author, Date, Branch and Only matches go; the words stay. */
  function clearFilters() {
    find.set({ authors: [], when: { kind: 'any' } });
    repo.focus = null;
    find.hide = false;
  }

  /** Alt+C and Alt+R: Aa and .* switch; false: neither was pressed. */
  function switchKeys(event: KeyboardEvent): boolean {
    if (toggleKeys(event, 'KeyC')) find.set({ cased: !c.cased });
    else if (toggleKeys(event, 'KeyR')) find.set({ regex: !c.regex });
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || switchKeys(event)) return;
    if (event.key !== 'Escape') return;
    close();
    event.preventDefault();
    event.stopPropagation();
  }

  function onfieldkey(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    find.step(event.shiftKey ? -1 : 1);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc and Alt+C, Alt+R of every control in it) -->
<div
  bind:this={root}
  bind:offsetHeight={height}
  {@attach passWheel}
  in:pop={{ going: false }}
  out:pop={{ going: true }}
  class="absolute top-1 right-1.5 z-float flex w-[420px] max-w-[calc(100%-12px)] origin-top-right flex-col gap-0.5 rounded-pop border border-line-strong p-[3px] frost-lifted glass:p-1"
  role="search"
  aria-label={t('git.find.title', { repo: visibleText(name) })}
  {onkeydown}
  {onfocusin}
  data-measure="git-find"
  data-find-window
  data-find-narrow={narrow || undefined}
>
  <!-- The long words' width, in the field's type: they stand where they fit. -->
  <span
    class="pointer-events-none invisible absolute text-row whitespace-pre"
    aria-hidden="true"
    bind:offsetWidth={longWords}
  >
    {t('git.find.text')}
  </span>
  <div class="flex min-w-0 items-center gap-0.5" data-find-top>
    <!-- The words 9 px in, as a field's of 26; at the end the count, 6 px before Aa. -->
    <Input
      bind:ref={field}
      bind:value={() => c.text, (text) => find.set({ text })}
      size="row"
      {placeholder}
      aria-label={t('git.find.text')}
      invalid={nothing && c.text.trim() !== ''}
      class="min-w-0 flex-1"
      onkeydown={onfieldkey}
      data-find-text
    >
      {#snippet trailing()}
        <!-- As wide as the longest count of its total, its words at its end: a step moves nothing. Without
             Aa and .* after it, it ends as far from the field's end as the words start from its start. -->
        <span
          class={[
            'grid shrink-0 text-right text-label whitespace-nowrap tabular-nums',
            count !== '' && !narrow && 'pr-1',
            nothing ? 'text-error' : 'text-muted',
          ]}
          data-find-count-place
        >
          {#each longest as words (words)}
            <span class="invisible col-start-1 row-start-1" aria-hidden="true">{words}</span>
          {/each}
          <span class="col-start-1 row-start-1" role="status" data-find-count>{count}</span>
        </span>
        {#if !narrow}
          {#each switches as toggle (toggle.id)}
            <FieldToggle
              pressed={toggle.on}
              icon={toggle.icon}
              label={toggle.label}
              keys={toggle.keys}
              onchange={(on) => flip(toggle.id, on)}
              size="sm"
              tint
              data-find-toggle={toggle.id}
            />
          {/each}
        {/if}
      {/snippet}
    </Input>
    <span class="contents" data-find-steps>
      <IconButton
        label={t('git.find.previous')}
        keys={['Shift', 'Enter']}
        icon={ArrowUp}
        size="row"
        disabled={!steps || nothing}
        onclick={() => find.step(-1)}
        data-find-previous
      />
      <IconButton
        label={t('git.find.next')}
        keys={['Enter']}
        icon={ArrowDown}
        size="row"
        disabled={!steps || nothing}
        onclick={() => find.step(1)}
        data-find-next
      />
    </span>
    <Popover.Root bind:open={filters}>
      <Popover.Trigger>
        {#snippet child({ props })}
          <IconButton
            {...props}
            label={latched ? t('git.find.filtersOf', { what: latchedWords }) : t('git.find.filters')}
            icon={ListFilter}
            size="row"
            variant="switch"
            active={latched || undefined}
            data-find-filters-button
          />
        {/snippet}
      </Popover.Trigger>
      <!-- The app's menu, 6 px under the plate, its right edge on the plate's. -->
      <Popover.Content
        label={t('git.find.filters')}
        width={POP_WIDTH.sm}
        side="bottom"
        align="end"
        offset={6}
        over={() => root?.getBoundingClientRect() ?? new DOMRect()}
        onkeydown={switchKeys}
        data-find-filters
      >
        <!-- Narrow, Aa and .* first: switches, as Only matches is. -->
        {#if narrow}
          {#each switches as toggle (toggle.id)}
            <Tip text={toggle.label} keys={toggle.keys} side="left">
              {#snippet children({ props })}
                <Popover.Action
                  {...props}
                  icon={toggle.icon}
                  label={toggle.label}
                  on={toggle.on}
                  onclick={() => flip(toggle.id, !toggle.on)}
                  data-find-toggle={toggle.id}
                />
              {/snippet}
            </Tip>
          {/each}
          <Popover.Line />
        {/if}
        <!-- A row's tooltip says what it does not: the names "Kim +2" leaves out, what Branch is. -->
        <FindChip
          id="author"
          icon={User}
          label={t('git.find.author')}
          tip={c.authors.length > 1 ? c.authors.map((a) => visibleText(a.name)).join(', ') : ''}
          value={namesWords(c.authors.map((a) => a.name))}
          onclear={() => find.set({ authors: [] })}
          plate={root}
        >
          <FindAuthors {repo} />
        </FindChip>
        <FindChip
          id="date"
          icon={Calendar}
          label={t('git.find.date')}
          value={c.when.kind === 'any' ? '' : whenChip(c.when)}
          width="content"
          bind:open={date}
          onclear={() => find.set({ when: { kind: 'any' } })}
          plate={root}
        >
          <FindWhen {repo} ondone={() => (date = false)} />
        </FindChip>
        <FindChip
          id="branch"
          icon={Branch}
          label={t('git.find.branch')}
          tip={branchTip}
          value={repo.focus ? branchWords(repo.focus) : ''}
          onclear={() => (repo.focus = null)}
          plate={root}
        >
          <FindBranches {repo} />
        </FindChip>
        <Popover.Line />
        <Tip text={t('git.find.onlyTip')} side="left">
          {#snippet children({ props })}
            <Popover.Action
              {...props}
              icon={EyeOff}
              label={t('git.find.only')}
              on={find.hide}
              onclick={() => (find.hide = !find.hide)}
              data-find-only
            />
          {/snippet}
        </Tip>
        {#if filtered}
          <Popover.Line />
          <Popover.Action
            icon={Eraser}
            label={t('git.find.clearFilters')}
            onclick={clearFilters}
            data-find-clear
          />
        {/if}
      </Popover.Content>
    </Popover.Root>
    <IconButton
      label={t('git.find.close')}
      keys={['Esc']}
      icon={X}
      size="row"
      onclick={close}
      data-find-close
    />
  </div>
  {#if find.error}
    <div class="px-2 py-1">
      <ErrorState scale="row" text={t('git.find.failed', { reason: find.error.message })} />
    </div>
  {/if}
</div>
