<script lang="ts">
  // The field of the Files panel: at rest exactly the drawn "Find in files"; with
  // the focus or text it has Match case, Whole word and Regular expression; with text, a row of chips
  // under it (Replace, Filter, Context) with the running search's Stop or the results' Collapse all. Replace
  // adds its field and Replace all; Filter its two globs and two switches. What cannot run says why
  // under its field.
  import {
    Button,
    ChipToggle,
    FieldToggle,
    IconButton,
    Input,
    PickControl,
    SearchField,
    Spinner,
    Switch,
  } from '@monolith/design-system';
  import { ChevronsDownUp, ChevronsUpDown, Stop } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { clear, forget, recent, type RecentSearch } from '$lib/workspace/find/history';
  import type { FindSession } from '$lib/workspace/find/session.svelte';
  import RecentSearches from './RecentSearches.svelte';

  interface Props {
    session: FindSession;
    projectId: string;
    /** The query's element, for those who focus it. */
    ref?: HTMLInputElement | null;
    /** Down, or Enter on results that are up to date: the first result. */
    onfirst: () => void;
    /** Esc in an empty field: the tree. */
    onleave: () => void;
    /** Replace all: its question. */
    onreplaceall: () => void;
  }

  let { session: s, projectId, ref = $bindable(null), onfirst, onleave, onreplaceall }: Props = $props();
  const t = i18n.t;
  const id = $props.id();

  let within = $state(false);
  let field: HTMLElement | null = $state(null);
  /** Something asked: the row of chips, and the rows they show, stand under the field. */
  let asked = $derived(s.query !== '' || s.replacement !== '' || s.filtered);
  /**
   * The toggles inside the field come with the focus too; the rows under it only with something
   * asked, so a click in the field does not move the tree under it.
   */
  let open = $derived(within || asked);
  let running = $derived(s.status === 'running' || s.status === 'waiting');
  let error = $derived(s.error);

  // ---- The history ----

  const control = new PickControl({ highlight: 'first' });
  let recentOpen = $state(false);
  let entries = $state.raw<RecentSearch[]>([]);
  /** Alt Up and Alt Down: where in the history the field is, and what was typed before. */
  let walked = -1;
  let typed: RecentSearch | null = null;

  /** Recent opens only with searches in it: "Clear recent" alone would clear nothing. */
  function showRecent(): void {
    entries = recent(projectId);
    recentOpen = entries.length > 0;
  }

  function take(entry: RecentSearch): void {
    recentOpen = false;
    s.restore(entry);
    void s.run();
  }

  function walk(dir: 1 | -1): void {
    const list = recent(projectId);
    if (walked === -1) typed = s.entry();
    const next = Math.max(-1, Math.min(list.length - 1, walked + dir));
    if (next === walked) return;
    walked = next;
    const entry = next === -1 ? typed : list[next];
    if (entry) s.restore(entry);
  }

  // ---- Keys ----

  const TOGGLES: Readonly<Record<string, 'caseSensitive' | 'wholeWord' | 'regex' | 'preserveCase'>> = {
    KeyC: 'caseSensitive',
    KeyW: 'wholeWord',
    KeyR: 'regex',
    KeyP: 'preserveCase',
  };

  /** Alt C, W, R, P anywhere in the find block. */
  function onblockkey(event: KeyboardEvent): void {
    const what = event.altKey && !event.ctrlKey && !event.shiftKey ? TOGGLES[event.code] : undefined;
    if (!what) return;
    event.preventDefault();
    s[what] = !s[what];
    if (what !== 'preserveCase') s.edited();
  }

  function onquerykey(event: KeyboardEvent): void {
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      walk(event.key === 'ArrowUp' ? 1 : -1);
      return;
    }
    if (recentOpen && event.key === 'Delete' && control.active?.startsWith('recent:')) {
      event.preventDefault();
      const entry = entries[Number(control.active.slice('recent:'.length))];
      if (entry) entries = forget(projectId, entry);
      if (entries.length === 0) recentOpen = false;
      return;
    }
    if (recentOpen && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      recentOpen = false;
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (s.upToDate && s.files.length + s.names.length > 0) onfirst();
      else void s.run();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (s.query === '') showRecent();
      else onfirst();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (running) s.stop();
      else if (s.query !== '') {
        s.query = '';
        s.edited();
      } else onleave();
    }
  }

  function edited(): void {
    walked = -1;
    recentOpen = false;
    s.edited();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (Alt and a letter, for the fields inside) -->
<div
  class="flex shrink-0 flex-col"
  onfocusin={() => (within = true)}
  onfocusout={(e) => {
    const next = e.relatedTarget;
    if (!(next instanceof Node && e.currentTarget.contains(next))) within = false;
  }}
  onkeydown={onblockkey}
  data-find
>
  <!-- 6 px over what follows it; alone, the panel's head keeps as much under it as over it. -->
  <div bind:this={field} class={asked ? 'mb-1.5' : undefined}>
    <SearchField
      bind:ref
      bind:value={s.query}
      placeholder={t('find.placeholder')}
      lead={14}
      inset={10}
      invalid={error?.kind === 'pattern' || error?.kind === 'multiline'}
      aria-describedby={error?.kind === 'pattern' || error?.kind === 'multiline' ? `${id}-error` : undefined}
      toggles={open ? toggles : undefined}
      clearKeys={['Esc']}
      oninput={edited}
      onclear={() => s.edited()}
      onkeydown={onquerykey}
      {@attach control.field}
      data-measure="find-field"
      data-find-query
    />
  </div>
  {#if error?.kind === 'pattern' || error?.kind === 'multiline'}
    <p id="{id}-error" class="mb-1.5 px-1 text-label text-error" role="alert" data-find-error={error.kind}>
      {error.kind === 'pattern' ? t('find.invalid', { reason: error.reason }) : t('find.byLine')}
    </p>
  {/if}

  {#if asked}
    <div class="flex h-row items-center gap-1.5" data-find-chips>
      <ChipToggle
        label={t('find.replace')}
        pressed={s.showReplace}
        onchange={(on) => (s.showReplace = on)}
        data-find-chip="replace"
      />
      <!-- On while a filter is set, also with its row folded; a click shows or folds the row. -->
      <ChipToggle
        label={t('find.filter')}
        pressed={s.showFilter || s.filtered}
        aria-expanded={s.showFilter}
        aria-controls="{id}-filter"
        onchange={() => (s.showFilter = !s.showFilter)}
        data-find-chip="filter"
      />
      <ChipToggle
        label={t('find.context')}
        pressed={s.context}
        onchange={(on) => {
          s.context = on;
          if (s.query) void s.run();
        }}
        data-find-chip="context"
      />
      <span class="min-w-0 flex-1"></span>
      {#if running}
        <span class="grid size-3.5 place-items-center" role="status" aria-label={t('find.searching')}>
          <Spinner size={12} />
        </span>
        <IconButton label={t('find.stop')} icon={Stop} size="xs" onclick={() => s.stop()} data-find-stop />
      {:else if s.files.length > 0}
        <IconButton
          label={s.allCollapsed ? t('find.expandAll') : t('find.collapseAll')}
          icon={s.allCollapsed ? ChevronsUpDown : ChevronsDownUp}
          size="xs"
          onclick={() => s.toggleAll()}
          data-find-fold
        />
      {/if}
    </div>
  {/if}

  {#if s.showReplace && asked}
    <div class="mt-1.5 flex items-center gap-1.5" data-find-replace>
      <Input
        bind:value={s.replacement}
        size="sm"
        placeholder={t('find.replaceText')}
        aria-label={t('find.replaceText')}
        class="min-w-0 flex-1"
        data-find-replacement
      >
        {#snippet trailing()}
          <FieldToggle
            text="AB"
            label={t('find.preserve')}
            keys={['Alt', 'P']}
            bind:pressed={s.preserveCase}
          />
        {/snippet}
      </Input>
      <Button
        size="sm"
        variant="quiet"
        disabled={!s.canReplaceAll}
        busy={s.replacing}
        onclick={onreplaceall}
        data-find-replace-all
      >
        {t('find.replaceAll')}
      </Button>
    </div>
  {/if}

  {#if s.showFilter && asked}
    <div id="{id}-filter" class="mt-1.5 flex flex-col gap-1.5" data-find-filter>
      <Input
        bind:value={s.include}
        size="sm"
        invalid={error?.kind === 'include'}
        placeholder={t('find.include')}
        aria-label={t('find.include')}
        oninput={edited}
        data-find-include
      />
      {#if error?.kind === 'include'}
        <p class="px-1 text-label text-error" role="alert">{t('find.invalidGlob')}</p>
      {/if}
      <Input
        bind:value={s.exclude}
        size="sm"
        invalid={error?.kind === 'exclude'}
        placeholder={t('find.exclude')}
        aria-label={t('find.exclude')}
        oninput={edited}
        data-find-exclude
      />
      {#if error?.kind === 'exclude'}
        <p class="px-1 text-label text-error" role="alert">{t('find.invalidGlob')}</p>
      {/if}
      <div class="flex min-h-row items-center justify-between gap-3 pr-1 pl-1.5 text-row text-fg">
        <span id="{id}-ignored">{t('find.ignored')}</span>
        <Switch
          labelledby="{id}-ignored"
          checked={s.includeIgnored}
          onchange={(on) => {
            s.includeIgnored = on;
            s.edited();
          }}
        />
      </div>
      <div class="flex min-h-row items-center justify-between gap-3 pr-1 pl-1.5 text-row text-fg">
        <span id="{id}-open">{t('find.openOnly')}</span>
        <Switch
          labelledby="{id}-open"
          checked={s.openOnly}
          onchange={(on) => {
            s.openOnly = on;
            s.edited();
          }}
        />
      </div>
    </div>
  {/if}
</div>

<RecentSearches
  bind:open={recentOpen}
  {entries}
  {control}
  anchor={field}
  onpick={take}
  onclear={() => {
    clear(projectId);
    entries = [];
    recentOpen = false;
  }}
/>

{#snippet toggles()}
  <FieldToggle
    text="Aa"
    label={t('find.case')}
    keys={['Alt', 'C']}
    pressed={s.caseSensitive}
    onchange={(on) => {
      s.caseSensitive = on;
      s.edited();
    }}
  />
  <FieldToggle
    text="ab"
    class="underline underline-offset-2"
    label={t('find.word')}
    keys={['Alt', 'W']}
    pressed={s.wholeWord}
    onchange={(on) => {
      s.wholeWord = on;
      s.edited();
    }}
  />
  <FieldToggle
    text=".*"
    label={t('find.regex')}
    keys={['Alt', 'R']}
    pressed={s.regex}
    onchange={(on) => {
      s.regex = on;
      s.edited();
    }}
  />
{/snippet}
