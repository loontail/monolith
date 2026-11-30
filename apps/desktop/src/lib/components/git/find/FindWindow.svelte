<script lang="ts">
  // The Find window: a text in the messages, hashes and authors, or in what the commits changed (on
  // Enter, slow); when, who, which branches (Solo), which paths, merges or not; how many of the
  // commits are kept, the previous and the next of them, Clear all. The graph follows at once. It
  // is not modal: the graph and the commit keep their keys. Esc empties the text, then folds it.
  // What is not kept is faint (Dim) or hidden, a row for each run of it (Hide).
  import { tick, untrack } from 'svelte';
  import {
    ChipToggle,
    ErrorState,
    FieldToggle,
    IconButton,
    Button,
    SearchField,
    Segmented,
    Spinner,
  } from '$lib/components/ui';
  import {
    ChevronDown,
    ChevronUp,
    Clock,
    Eye,
    EyeOff,
    Folder,
    GitMerge,
    GripVertical,
    Minimize2,
    Users,
    X,
  } from '$lib/components/ui/icons';
  import { Branch } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { LOOKS, takeWords, type Look, type Merges } from '$lib/git/find';
  import { localKey } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { soloOf } from '$lib/git/solo';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import FindAuthors from './FindAuthors.svelte';
  import FindBranches from './FindBranches.svelte';
  import FindChanges from './FindChanges.svelte';
  import FindPaths from './FindPaths.svelte';
  import FindSection from './FindSection.svelte';
  import FindWhen from './FindWhen.svelte';
  import { countWords, whenWords } from './words';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let c = $derived(find.conditions);
  let name = $derived(git.nameOf(projectId, repo.view));
  let field = $state<HTMLInputElement | null>(null);
  let count = $derived(countWords(find));

  let openWhen = $state(true);
  let openAuthors = $state(true);
  let openBranches = $state(false);
  let openPaths = $state(untrack(() => repo.find.conditions.paths.length > 0));

  // A path added from a menu shows where it can be taken out again.
  let paths = $derived(c.paths.length);
  $effect(() => {
    if (paths > 0) untrack(() => (openPaths = true));
  });

  // Ctrl+F, a menu's Filter by …: the text field takes the focus.
  $effect(() => {
    if (find.focusAsked === 0) return;
    void tick().then(() => {
      field?.focus();
      field?.select();
    });
  });

  const LOOK_WORDS: Readonly<Record<Look, MessageKey>> = {
    messages: 'git.find.messages',
    hashes: 'git.find.hashes',
    authors: 'git.find.authors',
  };

  function toggleLook(look: Look, on: boolean) {
    if (c.changes) find.set({ changes: false, look: [look] });
    else
      find.set({
        look: on ? LOOKS.filter((l) => l === look || c.look.includes(l)) : c.look.filter((l) => l !== look),
      });
  }

  /** What was typed, and the words in it (`author:kim `) taken as conditions. */
  function type(text: string, all = false) {
    const taken = takeWords(text, c, Date.now(), all, find.authors);
    if (!taken) {
      find.set({ text });
      return;
    }
    find.set({ ...taken.set, text: taken.text });
    for (const branch of taken.branches) {
      const local = repo.refs?.locals.some((b) => b.name === branch);
      repo.focus = soloOf(repo.focus, local ? localKey(branch) : `remote ${branch}`, true);
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (event.target === field && c.text !== '') find.set({ text: '' });
      else {
        find.fold();
        document.querySelector<HTMLElement>('[data-git-rows]')?.focus({ preventScroll: true });
      }
    }
  }

  function onfieldkey(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    type(c.text, true);
    if (c.changes) {
      if (
        !find.search?.running &&
        find.conditions.text.trim() !== '' &&
        find.search?.text !== find.conditions.text.trim()
      )
        void find.searchChanges();
      else find.step(event.shiftKey ? -1 : 1);
    } else find.step(event.shiftKey ? -1 : 1);
  }

  let branchesValue = $derived.by(() => {
    const focus = repo.focus;
    if (!focus) return t('git.find.allBranches');
    const names = focus.names.map((n) => visibleText(n.replace(/^(?:local|remote) /u, ''))).join(', ');
    return focus.mode === 'solo' ? names : t('git.find.allBut', { names });
  });
  let authorsValue = $derived(
    c.authors.length > 0 ? c.authors.map((a) => visibleText(a.name)).join(', ') : t('git.find.anyone'),
  );
  let pathsValue = $derived(
    c.paths.length === 0
      ? t('git.find.anyPath')
      : `${visibleText(c.paths[0] ?? '')}${c.paths.length > 1 ? ` +${c.paths.length - 1}` : ''}`,
  );
</script>

<div
  class="flex max-h-full w-80 max-w-full flex-col overflow-hidden rounded-lg border border-line-strong surface-card text-row shadow-pop"
  role="dialog"
  aria-modal="false"
  aria-label={t('git.find.title', { repo: visibleText(name) })}
  tabindex="-1"
  {onkeydown}
  data-find-window
>
  <div class="flex h-10 shrink-0 cursor-grab items-center gap-1 pr-1 pl-1.5" data-find-grip>
    <GripVertical size={14} class="shrink-0 text-faint" aria-hidden="true" />
    <span class="min-w-0 flex-1 truncate font-semibold">
      {t('git.find.title', { repo: visibleText(name) })}
    </span>
    {#if find.busy}<Spinner />{/if}
    <Segmented
      size="sm"
      label={t('git.find.dimOrHide')}
      value={find.hide ? 'hide' : 'dim'}
      items={[
        { value: 'dim', label: t('git.find.dim'), icon: Eye },
        { value: 'hide', label: t('git.find.hide'), icon: EyeOff },
      ]}
      onchange={(mode) => (find.hide = mode === 'hide')}
      data-find-mode
    />
    <IconButton
      label={t('git.find.fold')}
      icon={Minimize2}
      size="sm"
      onclick={() => find.fold()}
      data-find-fold
    />
    <IconButton label={t('git.find.close')} icon={X} size="sm" onclick={() => find.fold()} data-find-close />
  </div>
  <div class="min-h-0 flex-1 overflow-y-auto px-2.5 pb-1.5">
    <SearchField
      bind:ref={field}
      bind:value={() => c.text, (text) => type(text)}
      placeholder={t(c.changes ? 'git.find.textChanges' : 'git.find.text')}
      busy={find.search?.running ?? false}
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
    <div
      class="flex flex-wrap items-center gap-1.5 py-2"
      role="group"
      aria-label={t('git.find.inLabel')}
      data-find-look
    >
      <span class="text-label text-faint">{t('git.find.in')}</span>
      {#each LOOKS as look (look)}
        <ChipToggle
          label={t(LOOK_WORDS[look])}
          pressed={!c.changes && c.look.includes(look)}
          onchange={(on) => toggleLook(look, on)}
          data-find-look-chip={look}
        />
      {/each}
      <ChipToggle
        label={t('git.find.changes')}
        pressed={c.changes}
        keys={['Ctrl', 'Shift', 'F']}
        onchange={(changes) => find.set({ changes })}
        data-find-look-chip="changes"
      />
    </div>
    {#if c.changes}
      <div class="pb-2"><FindChanges {repo} /></div>
    {/if}
    {#if find.error}
      <div class="pb-2">
        <ErrorState scale="row" text={t('git.find.failed', { reason: find.error.message })} />
      </div>
    {/if}
    <FindSection
      id="when"
      icon={Clock}
      title={t('git.find.when')}
      value={whenWords(c.when)}
      bind:open={openWhen}
    >
      <FindWhen {repo} />
    </FindSection>
    <FindSection
      id="authors"
      icon={Users}
      title={t('git.find.authors')}
      value={authorsValue}
      bind:open={openAuthors}
    >
      <FindAuthors {repo} />
    </FindSection>
    <FindSection
      id="branches"
      icon={Branch}
      title={t('git.find.branches')}
      value={branchesValue}
      bind:open={openBranches}
    >
      <FindBranches {repo} />
    </FindSection>
    <FindSection
      id="paths"
      icon={Folder}
      title={t('git.find.paths')}
      value={pathsValue}
      bind:open={openPaths}
    >
      <FindPaths {repo} />
    </FindSection>
    <FindSection id="merges" icon={GitMerge} title={t('git.find.merges')}>
      {#snippet control()}
        <Segmented
          size="sm"
          label={t('git.find.merges')}
          value={c.merges}
          items={[
            { value: 'all', label: t('git.find.mergesAll') },
            { value: 'without', label: t('git.find.mergesWithout') },
            { value: 'only', label: t('git.find.mergesOnly') },
          ]}
          onchange={(merges: Merges) => find.set({ merges })}
          data-find-merges
        />
      {/snippet}
    </FindSection>
  </div>
  <div class="flex h-10 shrink-0 items-center gap-0.5 border-t border-line pr-1.5 pl-2.5">
    <span class="min-w-0 truncate text-label text-muted tabular-nums" role="status" data-find-count>
      {count}
    </span>
    {#if count !== ''}
      <IconButton
        label={t('git.find.previous')}
        keys={['Shift', 'F3']}
        icon={ChevronUp}
        size="sm"
        onclick={() => find.step(-1)}
        data-find-previous
      />
      <IconButton
        label={t('git.find.next')}
        keys={['F3']}
        icon={ChevronDown}
        size="sm"
        onclick={() => find.step(1)}
        data-find-next
      />
    {/if}
    <span class="flex-1"></span>
    <Button variant="ghost" size="sm" onclick={() => find.clear()} data-find-clear>
      {t('git.find.clear')}
    </Button>
  </div>
</div>
