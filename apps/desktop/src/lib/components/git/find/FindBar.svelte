<script lang="ts">
  // Find in the Git tab: the graph's head becomes its row while it is open (Ctrl+F, the head's Find),
  // the tools stepping aside until Esc brings them back; nothing stands over the rows. One field from
  // the head's one edge to the other, as high as the tools and on the same line under them: its
  // magnifier, the filters that are set as chips ("Kim ×", "7 days ×", the branches in Solo), the
  // words, and at its end the count ("2 of 5"), Aa and .*; after a hairline the previous and the next
  // (off while nothing filters), Only matches and ×, which closes it with everything it filters by.
  // Words nothing has: the count says so in red; the field draws no box of its own for it.
  // A filter is set by its word in the field (`author:`, `date:`, `branch:`, or `@` for an author):
  // its list opens at the word, what follows the word finds a row, and the row picked is a chip, the
  // word gone (`FindAuthors`, `FindDates`, `FindBranches`); under the empty field a list of them
  // (`FindHint`) types the word in. A chip's menu sets it as the filters' menus did. Where the head
  // has too little room for its words beside them (a narrow window) the chips fold into one with
  // their number, which stands in the magnifier's place so that the words keep some room, and Aa,
  // .* and Only matches are rows of that list, which the chip opens. The count keeps no room for
  // longer words there either.
  // Keys: Enter and Shift+Enter go to the next and the previous (F3 and Shift+F3 in the whole tab);
  // in a list ↓ ↑ and Enter or Tab pick; Backspace at the field's start takes the last chip out;
  // Alt+C and Alt+R (⌥⌘C and ⌥⌘R on macOS) switch Aa and .*; Esc closes the list first, then Find,
  // giving the focus back to where it was before it last came into the row (else to the rows).
  import { tick, untrack } from 'svelte';
  import {
    ChipButton,
    FieldToggle,
    IconButton,
    Input,
    PickControl,
    Popover,
    Tip,
  } from '@monolith/design-system';
  import {
    ArrowDown,
    ArrowUp,
    Branch,
    Calendar,
    CaseSensitive,
    EyeOff,
    ListFilter,
    Regex,
    Search,
    User,
    X,
  } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git } from '$lib/git';
  import type { When } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { capsOf } from '$lib/keys/chord';
  import { isMac } from '$lib/platform';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import FindAuthors from './FindAuthors.svelte';
  import FindBranches from './FindBranches.svelte';
  import FindDates from './FindDates.svelte';
  import FindHint from './FindHint.svelte';
  import FindToken from './FindToken.svelte';
  import FindWhen from './FindWhen.svelte';
  import { searchedOf, typedAt, withoutWord, withWord, type Qualifier, type TypedFilter } from './query';
  import { branchWords, countWords, figure, filtersWords, namesWords, whenChip } from './words';

  let {
    projectId,
    repo,
    narrow: asked,
  }: {
    projectId: string;
    repo: RepoState;
    /** Whether the head is too narrow for the chips, Aa and .*; measured where not given. */
    narrow?: boolean;
  } = $props();
  const t = i18n.t;

  /** The head's width under which the chips, Aa, .* and Only matches go into the list, px. */
  const WIDE = 560;
  /** How far left of a word its list's panel stands, px: its rows' words under the word. */
  const LIST_INSET = 12;

  let find = $derived(repo.find);
  let c = $derived(find.conditions);
  let name = $derived(git.nameOf(projectId, repo.view));
  let root = $state<HTMLElement | null>(null);
  let field = $state<HTMLInputElement | null>(null);
  let width = $state(0);
  let narrow = $derived(asked ?? (width > 0 && width < WIDE));

  // ---- The words ----

  /** What the field holds: the words looked for and the filters' words being typed. */
  let typed = $state(untrack(() => repo.find.conditions.text));
  let caret = $state(0);
  let focused = $state(false);

  // The text set elsewhere (cleared, Search commits for a name): the field shows it.
  $effect(() => {
    const text = c.text;
    untrack(() => {
      if (searchedOf(typed) === text) return;
      typed = text;
      caret = text.length;
    });
  });

  function type(text: string) {
    typed = text;
    hint = 'auto';
    find.set({ text: searchedOf(text) });
  }

  /** The caret moved. */
  function where() {
    if (field) caret = field.selectionStart ?? typed.length;
  }

  /** The words and the caret, set at once, the field keeping the focus. */
  function setText(text: string, at: number) {
    type(text);
    caret = at;
    void tick().then(() => {
      field?.focus();
      field?.setSelectionRange(at, at);
    });
  }

  // ---- What is set ----

  let selected = $derived(repo.selection.kind === 'commit' ? repo.selection.id : null);
  let count = $derived(find.error ? t('git.find.error') : countWords(find, selected));
  /**
   * The count's place: as wide as the longest it says of the same total ("5 of 5" for "2 of 5", "5
   * found"), so nothing in the field moves as it steps, and wider only for other words.
   */
  let longest = $derived(
    count === '' || find.matched === null || find.count === 0 || find.error || narrow
      ? []
      : [
          t('git.find.count', { n: figure(find.count), total: figure(find.count) }),
          t('git.find.found', { n: figure(find.count) }),
        ],
  );
  /** The previous and the next: of what Find keeps, or of the branches in Solo. */
  let steps = $derived(find.lit !== null || repo.focus?.mode === 'solo');
  let nothing = $derived(find.lit !== null && find.lit.size === 0);

  let authorValue = $derived(namesWords(c.authors.map((a) => a.name)));
  let dateValue = $derived(c.when.kind === 'any' ? '' : whenChip(c.when));
  let branchValue = $derived(repo.focus ? branchWords(repo.focus) : '');
  /** How many of Author, Date and Branch are set: the folded chip's number. */
  let setCount = $derived([authorValue, dateValue, branchValue].filter((v) => v !== '').length);

  /** Alt+C and Alt+R, as VS Code has them: ⌥⌘C and ⌥⌘R on macOS, where ⌥ alone types a letter. */
  const chord = (code: string) => ({ ctrl: isMac(), alt: true, shift: false, code });
  const toggleKeys = (event: KeyboardEvent, code: string) =>
    event.code === code &&
    event.altKey &&
    !event.shiftKey &&
    (isMac() ? event.metaKey && !event.ctrlKey : !event.ctrlKey && !event.metaKey);
  let switches = $derived([
    { id: 'case', on: c.cased, icon: CaseSensitive, label: t('git.find.case'), keys: capsOf(chord('KeyC')) },
    { id: 'regex', on: c.regex, icon: Regex, label: t('git.find.regex'), keys: capsOf(chord('KeyR')) },
  ]);
  const flip = (id: string, on: boolean) => find.set(id === 'case' ? { cased: on } : { regex: on });

  /** The chip whose menu is open; a chip of a filter not yet set stands while its menu does. */
  let menu = $state<Qualifier | null>(null);

  function clearFilters() {
    find.set({ authors: [], when: { kind: 'any' } });
    repo.focus = null;
    find.hide = false;
  }

  /** Backspace at the field's start: the last chip goes. */
  function dropLast(): boolean {
    if (branchValue !== '') repo.focus = null;
    else if (dateValue !== '') find.set({ when: { kind: 'any' } });
    else if (authorValue !== '') find.set({ authors: [] });
    else return false;
    return true;
  }

  // ---- The lists under the field ----

  const control = new PickControl({ tab: true });
  /** The list of what narrows: `auto` while the field is empty, `asked` by ↓ or the folded chip. */
  let hint = $state<'auto' | 'asked' | 'shut'>('auto');
  /** The filter's word whose list Esc or a pick closed: it stays closed until the word changes. */
  let shutWord = $state<string | null>(null);
  const keyOf = (word: TypedFilter) => `${word.kind} ${word.start} ${word.query}`;

  let word = $derived(focused ? typedAt(typed, caret) : null);
  let list = $derived<Qualifier | 'hint' | null>(
    word && keyOf(word) !== shutWord
      ? word.kind
      : focused && (hint === 'asked' || (hint === 'auto' && typed.trim() === ''))
        ? 'hint'
        : null,
  );
  $effect.pre(() => {
    control.highlight = list === 'hint' ? 'none' : 'first';
  });

  /** The list goes: Esc, or a press elsewhere. */
  function shut() {
    if (word && list === word.kind) shutWord = keyOf(word);
    else hint = 'shut';
  }

  /** A filter's row of the list under the empty field: its word is typed in. */
  function typeWord(kind: Qualifier) {
    const next = withWord(typed, caret, kind);
    shutWord = null;
    setText(next.text, next.caret);
  }

  /** A row of a word's list picked: the word goes; the list under the field waits until asked. */
  function picked() {
    if (!word) return;
    const next = withoutWord(typed, word);
    hint = 'shut';
    setText(next.text, next.caret);
  }

  function pickAuthor(author: { key: string; name: string }) {
    const on = c.authors.some((a) => a.key === author.key);
    find.set({ authors: on ? c.authors.filter((a) => a.key !== author.key) : [...c.authors, author] });
    picked();
  }

  function pickWhen(when: When) {
    find.set({ when });
    picked();
  }

  /** Pick days: the Date chip's menu, with its calendar. */
  function pickDays() {
    picked();
    menu = 'date';
  }

  // The words of what was typed up to a word, in the field's type: where its list opens.
  let lead = $state(0);
  /** Where a list opens: under the head, at the word, or at the field's start. */
  function place(): DOMRect {
    const bar = root?.getBoundingClientRect();
    const input = field?.getBoundingClientRect();
    if (!bar || !input) return new DOMRect();
    const x = input.left + (word ? lead - (field?.scrollLeft ?? 0) : 0) - LIST_INSET;
    return new DOMRect(Math.max(bar.left, x), bar.top, 0, bar.height);
  }

  // ---- The focus ----

  /**
   * What had the focus when it opened, or when the focus last came into it from elsewhere in the
   * page (not from a menu of its own): Esc and × give it back. A row's is the rows' list's.
   */
  let before: HTMLElement | null = null;
  const keep = (from: Element | null) => {
    if (from instanceof HTMLElement && from !== document.body)
      before = from.closest<HTMLElement>('[data-git-rows]') ?? from;
  };
  keep(document.activeElement);
  function onfocusin(event: FocusEvent) {
    const from = event.relatedTarget;
    if (from instanceof Element && !root?.contains(from) && !from.closest('[data-overlay]')) keep(from);
  }

  // Ctrl+F, the toolbar's Find, the refs' Search commits: the field takes the focus.
  $effect(() => {
    if (!find.wantsFocus || !field) return;
    untrack(() => {
      find.wantsFocus = false;
      void tick().then(() => {
        field?.focus();
        field?.select();
        where();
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
    giveBack();
    find.close();
  }

  // ---- Keys ----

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
    if (list !== null && event.target === field) shut();
    else close();
    event.preventDefault();
    event.stopPropagation();
  }

  function onfieldkey(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (event.isComposing) return;
    const input = event.currentTarget;
    if (event.key === 'Enter') {
      event.preventDefault();
      find.step(event.shiftKey ? -1 : 1);
    } else if (event.key === 'ArrowDown' && list === null) {
      event.preventDefault();
      hint = 'asked';
      shutWord = null;
    } else if (
      event.key === 'Backspace' &&
      input.selectionStart === 0 &&
      input.selectionEnd === 0 &&
      dropLast()
    )
      event.preventDefault();
  }

  /** The folded chip: the list of what narrows, where its filters, Aa, .* and Only matches are. */
  function openHint() {
    hint = 'asked';
    shutWord = null;
    field?.focus();
  }

  /** A chip's menu closed: where its chip goes with it, the field has the focus. */
  function menuOpen(kind: Qualifier, open: boolean) {
    if (open) menu = kind;
    else if (menu === kind) {
      menu = null;
      const value = kind === 'author' ? authorValue : kind === 'date' ? dateValue : branchValue;
      if (value === '') void tick().then(() => field?.focus());
    }
  }

  let placeholder = $derived(
    typed !== '' || (!narrow && setCount > 0) ? '' : narrow ? t('git.find.label') : t('git.find.text'),
  );
  let label = $derived(t('git.find.title', { repo: visibleText(name) }));
</script>

{#snippet token(kind: Qualifier)}
  {#if kind === 'author'}
    <FindToken
      id="author"
      label={t('git.find.author')}
      icon={User}
      value={authorValue}
      tip={c.authors.length > 1 ? c.authors.map((a) => visibleText(a.name)).join(', ') : ''}
      head={root}
      bind:open={() => menu === 'author', (open) => menuOpen('author', open)}
      onclear={() => {
        find.set({ authors: [] });
        field?.focus();
      }}
    >
      <FindAuthors {repo} />
    </FindToken>
  {:else if kind === 'date'}
    <FindToken
      id="date"
      label={t('git.find.date')}
      icon={Calendar}
      value={dateValue}
      width="content"
      head={root}
      bind:open={() => menu === 'date', (open) => menuOpen('date', open)}
      onclear={() => {
        find.set({ when: { kind: 'any' } });
        field?.focus();
      }}
    >
      <FindWhen {repo} ondone={() => menuOpen('date', false)} />
    </FindToken>
  {:else}
    <FindToken
      id="branch"
      label={t('git.find.branch')}
      icon={Branch}
      value={branchValue}
      tip={repo.focus && repo.focus.names.length > 1 ? branchWords(repo.focus, true) : ''}
      head={root}
      bind:open={() => menu === 'branch', (open) => menuOpen('branch', open)}
      onclear={() => {
        repo.focus = null;
        field?.focus();
      }}
    >
      <FindBranches {repo} />
    </FindToken>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc and Alt+C, Alt+R of every control in it) -->
<div
  bind:this={root}
  bind:clientWidth={width}
  class="relative flex h-full min-w-0 flex-1 items-center"
  role="search"
  aria-label={label}
  {onkeydown}
  {onfocusin}
  data-find-bar
  data-find-narrow={narrow || undefined}
>
  <!-- What is typed up to a word, in the field's type: its list opens at the word. -->
  <span
    class="pointer-events-none invisible absolute top-0 left-0 text-base whitespace-pre"
    aria-hidden="true"
    bind:offsetWidth={lead}
  >
    {word ? typed.slice(0, word.start) : ''}
  </span>
  <Input
    bind:ref={field}
    bind:value={() => typed, type}
    bare
    {placeholder}
    aria-label={t('git.find.label')}
    aria-invalid={nothing && c.text.trim() !== '' ? 'true' : undefined}
    class="min-w-0 flex-1"
    onkeydown={onfieldkey}
    oninput={where}
    onkeyup={where}
    onclick={where}
    onfocus={() => {
      focused = true;
      hint = 'auto';
      where();
    }}
    onblur={() => (focused = false)}
    {@attach control.field}
    data-find-text
  >
    {#snippet leading()}
      {#if !narrow}
        <span class="grid size-control-md shrink-0 place-items-center text-muted" aria-hidden="true">
          <Search size={16} />
        </span>
      {:else}
        <Tip text={setCount > 0 ? filtersWords(c, repo.focus, find.hide) : t('git.find.filters')}>
          {#snippet children({ props })}
            <ChipButton
              {...props}
              icon={ListFilter}
              label={setCount > 0 ? String(setCount) : ''}
              on={setCount > 0}
              aria-label={setCount > 0
                ? t('git.find.filtersOf', { what: filtersWords(c, repo.focus, find.hide) })
                : t('git.find.filters')}
              aria-expanded={list === 'hint'}
              onmousedown={(e: MouseEvent) => e.preventDefault()}
              onclick={openHint}
              data-find-folded
            />
          {/snippet}
        </Tip>
      {/if}
      <!-- Narrow, a chip stands only while its menu is open (Pick days). -->
      {#each ['author', 'date', 'branch'] as const as kind (kind)}
        {@const value = kind === 'author' ? authorValue : kind === 'date' ? dateValue : branchValue}
        {#if menu === kind || (!narrow && value !== '')}{@render token(kind)}{/if}
      {/each}
    {/snippet}
    {#snippet trailing()}
      <!-- As wide as the longest count of its total, its words at its end: a step moves nothing. -->
      <span
        class={[
          'grid shrink-0 text-right text-label whitespace-nowrap tabular-nums',
          count !== '' && 'px-1',
          nothing || find.error ? 'text-error' : 'text-muted',
        ]}
        data-find-count-place
      >
        {#each longest as words (words)}
          <span class="invisible col-start-1 row-start-1" aria-hidden="true">{words}</span>
        {/each}
        <span
          class="col-start-1 row-start-1"
          role="status"
          aria-label={find.error ? t('git.find.failed', { reason: find.error.message }) : undefined}
          data-find-count
        >
          {count}
        </span>
      </span>
      {#if !narrow}
        {#each switches as toggle (toggle.id)}
          <FieldToggle
            pressed={toggle.on}
            icon={toggle.icon}
            label={toggle.label}
            keys={toggle.keys}
            onchange={(on) => flip(toggle.id, on)}
            tint
            data-find-toggle={toggle.id}
          />
        {/each}
      {/if}
    {/snippet}
  </Input>
  {#if !narrow}<span class="rule" role="separator" aria-orientation="vertical"></span>{/if}
  <span class="flex shrink-0 items-center gap-0.5" data-find-steps>
    <IconButton
      label={t('git.find.previous')}
      keys={['Shift', 'Enter']}
      icon={ArrowUp}
      size="lg"
      corner="nested"
      disabled={!steps || nothing}
      onclick={() => find.step(-1)}
      data-find-previous
    />
    <IconButton
      label={t('git.find.next')}
      keys={['Enter']}
      icon={ArrowDown}
      size="lg"
      corner="nested"
      disabled={!steps || nothing}
      onclick={() => find.step(1)}
      data-find-next
    />
    {#if !narrow}
      <IconButton
        label={t('git.find.only')}
        icon={EyeOff}
        size="lg"
        corner="nested"
        variant="switch"
        active={find.hide || undefined}
        tip="bottom"
        onclick={() => (find.hide = !find.hide)}
        data-find-only
      />
    {/if}
    <IconButton
      label={t('git.find.close')}
      keys={['Esc']}
      icon={X}
      size="lg"
      corner="nested"
      onclick={close}
      data-find-close
    />
  </span>
</div>

<!-- Under the head, at the word being typed or at the field's start; the field keeps the focus and
     the keys. -->
<Popover.Root bind:open={() => list !== null, (open) => !open && shut()}>
  <Popover.Content
    label={list === 'hint' || list === null ? t('git.find.filters') : t(`git.find.${list}`)}
    width={list === 'date' || list === 'hint' ? POP_WIDTH.sm : 264}
    initialFocus="none"
    over={place}
    keep={root}
    data-find-list={list ?? undefined}
  >
    {#if list === 'hint'}
      <FindHint {repo} {control} {narrow} onword={typeWord} onclear={clearFilters} />
    {:else if list === 'author'}
      <FindAuthors {repo} {control} query={word?.query ?? ''} onpick={pickAuthor} />
    {:else if list === 'date'}
      <FindDates {repo} {control} query={word?.query ?? ''} onpick={pickWhen} ondays={pickDays} />
    {:else if list === 'branch'}
      <FindBranches {repo} {control} query={word?.query ?? ''} onpick={picked} />
    {/if}
  </Popover.Content>
</Popover.Root>

<style>
  /* A hairline between the field and the steps, as between the tools' groups: 16 px of the 32 at
     their middle, 8 px of air each side. */
  .rule {
    flex: none;
    width: 1px;
    height: calc(var(--spacing) * 4);
    margin: 0 calc(var(--spacing) * 2);
    background: var(--line);
  }
  @media (forced-colors: active) {
    .rule {
      background: CanvasText;
    }
  }
</style>
