<script lang="ts">
  // Find in the Git tab: a row under the graph's head (GitToolbar), the island's width, its content at
  // most 720 px at its right end, under Find, which ends the head, in two rows. Above, the text field across the whole content (the
  // messages, hashes and authors, as typed; Aa and .*). Below, a chip for each filter (Author, Date,
  // Branch, which is Solo), each with the menu that sets it, and Clear; at the row's right end where
  // the selected commit is among those kept with the previous and the next, Only matches (the rest
  // hidden, a row for each run of it, instead of standing grey beside what it keeps), and × that
  // closes it with everything it filters by; where the row is too narrow they go under the chips
  // together, and a narrow strip has Only matches as its eye alone. The tools over it keep their
  // place; what is under it closes it with its own line. The graph follows at once. It holds no keys
  // of the graph's: Enter and Shift+Enter in the field go to the next and the previous, Esc empties
  // the field, then closes the strip.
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
  import { ChevronDown, ChevronUp, Eye, EyeOff, X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { NO_CONDITIONS } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import FindAuthors from './FindAuthors.svelte';
  import FindBranches from './FindBranches.svelte';
  import FindChip from './FindChip.svelte';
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
    find.step(event.shiftKey ? -1 : 1);
  }
</script>

<!-- The row: the head's sides, 6 px under it; its content at its right end, under Find. -->
<div class="shrink-0 px-1.5 pb-1.5" data-git-find>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc of every control in it) -->
  <div
    class="@container/find ml-auto grid max-w-[720px] min-w-0 gap-0.5"
    role="search"
    aria-label={t('git.find.title', { repo: visibleText(name) })}
    {onkeydown}
    data-find-strip
  >
    <SearchField
      bind:ref={field}
      bind:value={() => c.text, (text) => find.set({ text })}
      placeholder={t('git.find.text')}
      busy={find.busy}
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
    <!-- A row of 30 under the field, from its start to its end. -->
    <div class="flex min-w-0 flex-wrap items-center gap-1 py-0.5" data-find-row>
      <div class="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label={t('git.find.filters')}>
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
        {#if !clean}
          <Button variant="link" size="sm" class="ml-1" onclick={() => find.clear()} data-find-clear>
            {t('git.find.clear')}
          </Button>
        {/if}
      </div>
      <div class="ml-auto flex shrink-0 items-center gap-1" data-find-steps>
        {#if steps}
          <!-- As wide for "Reading…" as for "2 of 5": the steps keep their place as it counts. -->
          <span
            class={[
              'text-label whitespace-nowrap text-muted tabular-nums',
              count !== '' && 'mr-0.5 min-w-16 text-right',
            ]}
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
        <!-- Its words 10 px in with its border, 6 from its eye; narrow, its eye alone in a square of 26. -->
        <Tip text={t('git.find.onlyTip')}>
          {#snippet children({ props })}
            <Pressable
              {...props}
              pressed={find.hide}
              class={[
                'ml-1 inline-flex h-[26px] items-center gap-1.5 rounded-sm border px-[9px] text-label whitespace-nowrap transition-colors @max-[600px]/find:px-[5px]',
                find.hide
                  ? 'border-line-strong bg-selected text-fg forced-colors:border-[Highlight]'
                  : 'border-line text-muted over:border-line-strong over:text-fg',
              ]}
              onclick={() => (find.hide = !find.hide)}
              data-find-only
            >
              {#if find.hide}<EyeOff size={14} class="shrink-0" />{:else}<Eye
                  size={14}
                  class="shrink-0"
                />{/if}
              <!-- A narrow strip keeps its eye alone; the tooltip says what it is. -->
              <span class="@max-[600px]/find:sr-only">{t('git.find.only')}</span>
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
    </div>
    {#if find.error}
      <ErrorState scale="row" text={t('git.find.failed', { reason: find.error.message })} />
    {/if}
  </div>
</div>
