<script lang="ts">
  // Find in the Git tab: a strip on top of the graph, in two rows. Above, the text field (the
  // messages, hashes and authors; Aa and .*), where the selected commit is among those kept with the
  // previous and the next, Only matches (the rest hidden, a row for each run of it, instead of
  // faint), and × that closes it with everything it filters by. Below, a chip for each filter
  // (Author, Date, Branch, which is Solo, Path, and ⋯ for the rest), each with the menu that sets it,
  // and Clear. The graph follows at once; words typed into the field (`author:kim `) become chips.
  // While the text is looked for in the changes, a third row says how far that got. It holds no
  // keys of the graph's: Enter and Shift+Enter in the field go to the next and the previous, Esc
  // empties the field, then closes the strip.
  import { tick, untrack } from 'svelte';
  import {
    Button,
    ErrorState,
    FieldToggle,
    IconButton,
    Pressable,
    SearchField,
    Tip,
  } from '$lib/components/ui';
  import { ChevronDown, ChevronUp, Ellipsis, Eye, EyeOff, X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { NO_CONDITIONS, takeWords } from '$lib/git/find';
  import { localKey } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { soloOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';
  import FindAuthors from './FindAuthors.svelte';
  import FindBranches from './FindBranches.svelte';
  import FindChanges from './FindChanges.svelte';
  import FindChip from './FindChip.svelte';
  import FindMore from './FindMore.svelte';
  import FindPaths from './FindPaths.svelte';
  import FindWhen from './FindWhen.svelte';
  import { branchWords, countWords, namesWords, whenChip } from './words';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let c = $derived(find.conditions);
  let name = $derived(git.nameOf(projectId, repo.view));
  let field = $state<HTMLInputElement | null>(null);
  let selected = $derived(repo.selection.kind === 'commit' ? repo.selection.id : null);
  let count = $derived(countWords(find, selected));
  /** The previous and the next: of what Find keeps, or of the branches in Solo. */
  let steps = $derived(find.lit !== null || repo.focus?.mode === 'solo');
  let nothing = $derived(find.lit !== null && find.lit.size === 0);
  /** Nothing to clear. */
  let clean = $derived(
    JSON.stringify(c) === JSON.stringify(NO_CONDITIONS) && repo.focus === null && find.search === null,
  );
  /** The menus of ⋯, and of the chips of what it sets. */
  let more = $state(false);
  let date = $state(false);
  let merges = $state(false);
  let changes = $state(false);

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

  /** What was typed, and the words in it (`author:kim `) taken as conditions. */
  function type(text: string, all = false) {
    const taken = takeWords(text, c, Date.now(), all, find.everyone);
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

  /** A word of ⋯ goes into the field, which takes the focus after it. */
  async function insert(word: string) {
    const text = c.text.trim() === '' ? word : `${c.text.trimEnd()} ${word}`;
    find.set({ text });
    more = merges = changes = false;
    await tick();
    field?.focus();
    field?.setSelectionRange(text.length, text.length);
  }

  function rows() {
    document.querySelector<HTMLElement>('[data-git-rows]')?.focus({ preventScroll: true });
  }

  function close() {
    find.close();
    rows();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.target === field && c.text !== '') find.set({ text: '' });
    else close();
  }

  function onfieldkey(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    type(c.text, true);
    const text = find.conditions.text.trim();
    if (find.conditions.changes && text !== '' && !find.search?.running && find.search?.text !== text)
      void find.searchChanges();
    else find.step(event.shiftKey ? -1 : 1);
  }

  let mergesWord = $derived(t(c.merges === 'only' ? 'git.find.mergesOnly' : 'git.find.mergesWithout'));
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc of every control in it) -->
<div
  class="grid min-w-0 shrink-0 gap-[7px] border-b border-line p-2"
  role="search"
  aria-label={t('git.find.title', { repo: visibleText(name) })}
  {onkeydown}
  data-find-strip
>
  <div class="flex min-w-0 items-center gap-1">
    <SearchField
      bind:ref={field}
      bind:value={() => c.text, (text) => type(text)}
      placeholder={t(c.changes ? 'git.find.textChanges' : 'git.find.text')}
      busy={find.busy || (find.search?.running ?? false)}
      class="min-w-0 flex-1"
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
    {#if steps}
      <span
        class={['shrink-0 text-label whitespace-nowrap text-muted tabular-nums', count !== '' && 'mr-1 ml-2']}
        role="status"
        data-find-count
      >
        {count}
      </span>
      <IconButton
        label={t('git.find.previous')}
        keys={['Shift', 'F3']}
        icon={ChevronUp}
        size="sm"
        disabled={nothing}
        onclick={() => find.step(-1)}
        data-find-previous
      />
      <IconButton
        label={t('git.find.next')}
        keys={['F3']}
        icon={ChevronDown}
        size="sm"
        disabled={nothing}
        onclick={() => find.step(1)}
        data-find-next
      />
    {/if}
    <Tip text={t('git.find.onlyTip')}>
      {#snippet children({ props })}
        <Pressable
          {...props}
          pressed={find.hide}
          class={[
            'ml-1 inline-flex h-[26px] shrink-0 items-center gap-[5px] rounded-sm border px-2 text-label whitespace-nowrap transition-colors',
            find.hide
              ? 'border-line-strong bg-selected text-fg forced-colors:border-[Highlight]'
              : 'border-line text-muted over:border-line-strong over:text-fg',
          ]}
          onclick={() => (find.hide = !find.hide)}
          data-find-only
        >
          {#if find.hide}<EyeOff size={14} class="shrink-0" />{:else}<Eye size={14} class="shrink-0" />{/if}
          {t('git.find.only')}
        </Pressable>
      {/snippet}
    </Tip>
    <IconButton
      label={t('git.find.close')}
      keys={['Esc']}
      icon={X}
      size="sm"
      onclick={close}
      data-find-close
    />
  </div>
  <div class="flex min-w-0 flex-wrap items-center gap-[5px]" role="group" aria-label={t('git.find.filters')}>
    <FindChip
      id="author"
      label={t('git.find.author')}
      title={t('git.find.author')}
      tip={t('git.find.authorTip')}
      value={namesWords(c.authors.map((a) => a.name))}
      onclear={() => find.set({ authors: [] })}
    >
      <FindAuthors {repo} />
    </FindChip>
    <FindChip
      id="date"
      label={t('git.find.date')}
      title={t('git.find.date')}
      tip={t('git.find.dateTip')}
      value={c.when.kind === 'any' ? '' : whenChip(c.when)}
      width={252}
      bind:open={date}
      onclear={() => find.set({ when: { kind: 'any' } })}
    >
      <FindWhen {repo} ondone={() => (date = false)} />
    </FindChip>
    <FindChip
      id="branch"
      label={t('git.find.branch')}
      title={t('git.find.branch')}
      tip={t('git.find.branchTip')}
      value={repo.focus ? branchWords(repo.focus) : ''}
      onclear={() => (repo.focus = null)}
    >
      <FindBranches {repo} />
    </FindChip>
    <FindChip
      id="path"
      label={t('git.find.path')}
      title={t('git.find.path')}
      tip={t('git.find.pathTip')}
      value={namesWords(c.paths)}
      width={300}
      onclear={() => find.set({ paths: [] })}
    >
      <FindPaths {repo} />
    </FindChip>
    {#if c.merges !== 'all'}
      <FindChip
        id="merges"
        label={t('git.find.merges')}
        title={t('git.find.moreTitle')}
        tip={t('git.find.mergesTip')}
        value={mergesWord}
        width={300}
        bind:open={merges}
        onclear={() => find.set({ merges: 'all' })}
      >
        <FindMore {repo} onword={insert} />
      </FindChip>
    {/if}
    {#if c.changes}
      <FindChip
        id="changes"
        label={t('git.find.textIn')}
        title={t('git.find.moreTitle')}
        tip={t('git.find.changesTip')}
        value={t('git.find.theChanges')}
        width={300}
        bind:open={changes}
        onclear={() => find.set({ changes: false })}
      >
        <FindMore {repo} onword={insert} />
      </FindChip>
    {/if}
    <FindChip
      id="more"
      label=""
      icon={Ellipsis}
      title={t('git.find.moreTitle')}
      tip={t('git.find.moreTip')}
      width={300}
      bind:open={more}
    >
      <FindMore {repo} onword={insert} />
    </FindChip>
    {#if !clean}
      <Button variant="link" size="sm" class="mr-0.5 ml-auto" onclick={() => find.clear()} data-find-clear>
        {t('git.find.clear')}
      </Button>
    {/if}
  </div>
  {#if c.changes}
    <FindChanges {repo} />
  {/if}
  {#if find.error}
    <ErrorState scale="row" text={t('git.find.failed', { reason: find.error.message })} />
  {/if}
</div>
