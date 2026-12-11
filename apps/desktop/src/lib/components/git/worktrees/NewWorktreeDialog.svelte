<script lang="ts">
  // "New worktree": one line on what a worktree is, then its branch, new or existing, the base a new
  // one starts from and the folder it gets, labels in one column. The folder is the core's, shown short
  // with a copy of the whole. Asked from Git, it offers to open a new chat in it (New chat starts in
  // it anyway). Git runs the repository's hooks, so Create waits for the project's trust; nothing is
  // made before the click.
  import { untrack } from 'svelte';
  import {
    Button,
    Checkbox,
    CopyButton,
    CutText,
    Dialog,
    ErrorState,
    Input,
    LoadingState,
    Segmented,
    Select,
    Tip,
  } from '@monolith/design-system';
  import { Folder, GitBranch } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { problemText } from '$lib/components/worktrees/text';
  import { git } from '$lib/git';
  import { dashed, validName } from '$lib/git/names';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, worktrees } from '$lib/stores';
  import type { CreatePrompt, NewWorktree } from '$lib/stores/worktrees.svelte';
  import { firstChoice, folderFor, keptChoice } from '$lib/worktrees/model';

  const t = i18n.t;
  const form = $props.id();

  let now = $derived(worktrees.create);
  /** It stays for the end of the dialog's motion. */
  let prompt = $state.raw<CreatePrompt | null>(null);
  $effect.pre(() => {
    if (now) prompt = now;
  });
  // The trust gate opened from here stands above: this dialog waits behind it.
  let open = $derived(now !== null && sessions.trust === null);
  let plan = $derived(prompt?.plan ?? null);

  let mode = $state<'new' | 'existing'>('new');
  let name = $state('');
  let base = $state<string | null>(null);
  let existing = $state<string | null>(null);
  let chat = $state(false);
  /** The request the fields are of, and the name its last plan offered. */
  let request: NewWorktree | null = null;
  let planned = '';
  $effect.pre(() => {
    const read = plan;
    const asked = prompt?.request;
    if (!read || !asked) return;
    untrack(() => {
      const choice =
        asked === request
          ? keptChoice({ mode, name, base, existing }, planned, read, asked.start)
          : firstChoice(read, asked.start);
      if (asked !== request) chat = false;
      request = asked;
      planned = read.branch;
      mode = choice.mode;
      name = choice.name;
      base = choice.base;
      existing = choice.existing;
    });
  });

  /** The repository's folder: what the worktree is a second checkout of. */
  let repoName = $derived(plan?.checkout?.split(/[\\/]/u).findLast(Boolean) ?? '');
  let names = $derived((plan?.bases ?? []).map((b) => b.name));
  let checkedOut = $derived(t('worktree.new.checkedOut', { repo: visibleText(repoName) }));
  let bases = $derived([
    ...(base !== null && !names.includes(base)
      ? [{ value: base, label: base.slice(0, 7), icon: GitBranch }]
      : []),
    ...(plan?.bases ?? []).map((b) => ({
      value: b.name,
      label: visibleText(b.name),
      icon: GitBranch,
      detail: b.current ? checkedOut : b.upstream ? visibleText(b.upstream) : undefined,
    })),
  ]);
  let used = $derived.by(() => {
    const refs = prompt?.request.repoId ? git.repo(prompt.request.repoId)?.refs : null;
    const there = (refs?.locals ?? []).filter((b) => b.current || b.worktree !== null).map((b) => b.name);
    return new Set([...there, ...(plan?.bases ?? []).filter((b) => b.current).map((b) => b.name)]);
  });
  let free = $derived(
    names.map((value) => ({
      value,
      label: visibleText(value),
      icon: GitBranch,
      why: used.has(value) ? t('worktree.new.elsewhere') : undefined,
    })),
  );
  let error = $derived.by(() => {
    if (mode === 'existing' || name === '') return null;
    if (!validName(name)) return t('worktree.new.badName');
    return names.includes(name) ? t('worktree.new.taken') : null;
  });
  let branch = $derived(mode === 'new' ? name : (existing ?? ''));
  let valid = $derived(
    plan !== null &&
      plan.problem === null &&
      branch !== '' &&
      error === null &&
      (mode === 'existing' || base !== null),
  );
  /** What Create waits for that nothing else on the form says. */
  let waits = $derived.by(() => {
    if (plan === null || plan.problem !== null || !plan.trusted || error !== null) return undefined;
    // An existing one is picked in a select that says it already.
    return mode === 'new' && name === '' ? t('worktree.new.typeName') : undefined;
  });
  let folder = $derived(plan ? folderFor(plan, branch) : '');
  /** The folder split where its own name starts: that is what is read. */
  let folderParts = $derived.by(() => {
    const at = Math.max(folder.lastIndexOf('\\'), folder.lastIndexOf('/')) + 1;
    return { parent: folder.slice(0, at), own: folder.slice(at) };
  });

  /** A part of the folder is cut: the tooltip says it whole. */
  let parentCut = $state(false);
  let ownCut = $state(false);
  /**
   * The path's room and its own name's: the parent's is what is left, its box as wide as its words,
   * so the ellipsis stands at the path's start and the name right after the parent.
   */
  let pathBox = $state.raw<DOMRectReadOnly | undefined>();
  let ownBox = $state.raw<DOMRectReadOnly | undefined>();
  let parentRoom = $derived(pathBox && ownBox ? Math.max(0, pathBox.width - ownBox.width) : undefined);

  const close = () => worktrees.cancelCreate();
  function create(event: SubmitEvent) {
    event.preventDefault();
    if (!valid || !plan?.trusted) return;
    void worktrees.confirmCreate({ kind: mode, name: branch }, mode === 'new' ? (base ?? '') : branch, {
      chat: chat && prompt?.request.chat !== undefined,
    });
  }

  const label = 'text-row text-muted';
</script>

<Dialog
  {open}
  title={t('worktree.new.title')}
  description={repoName ? t('worktree.new.about', { repo: visibleText(repoName) }) : undefined}
  busy={prompt?.busy === true && plan !== null}
  onclose={close}
>
  {#if plan === null && prompt?.error}
    <ErrorState scale="row" text={visibleText(prompt.error.message)} />
  {:else if plan === null}
    <LoadingState scale="row" />
  {:else if plan.problem !== null}
    <p class="text-muted">{t('worktree.new.problem', { reason: problemText(plan.problem, t) })}</p>
    {#if plan.problemDetail}<p class="text-label text-faint">{visibleText(plan.problemDetail)}</p>{/if}
  {:else}
    <form id={form} class="grid gap-3.5" onsubmit={create} data-worktree-create>
      <div class="grid grid-cols-[58px_minmax(0,1fr)] items-center gap-x-3.5 gap-y-3">
        <span class={label} id="{form}-branch">{t('worktree.new.branch')}</span>
        <Segmented
          value={mode}
          label={t('worktree.new.branch')}
          class="flex w-full *:flex-1 *:justify-center"
          items={[
            { value: 'new', label: t('worktree.new.newBranch') },
            { value: 'existing', label: t('worktree.new.existingBranch') },
          ]}
          onchange={(next) => (mode = next)}
        />
        {#if mode === 'new'}
          <label for="{form}-name" class={label}>{t('worktree.new.name')}</label>
          <div class="grid min-w-0 gap-1.5">
            <Input
              bind:value={() => name, (text) => (name = dashed(text))}
              id="{form}-name"
              invalid={error !== null}
              maxlength={255}
              aria-describedby={error ? `${form}-name-error` : undefined}
              data-worktree-branch
            />
            {#if error}
              <p id="{form}-name-error" class="text-label wrap-anywhere text-error" role="alert">{error}</p>
            {/if}
          </div>
          <span class={label}>{t('worktree.new.from')}</span>
          <Select
            value={base}
            label={t('worktree.new.from')}
            items={bases}
            width="full"
            onchange={(value) => (base = value)}
          />
        {:else}
          <span class={label}>{t('worktree.new.name')}</span>
          <Select
            value={existing}
            label={t('worktree.new.existingBranch')}
            items={free}
            width="full"
            placeholder={t('worktree.new.pickBranch')}
            empty={t('worktree.new.none')}
            onchange={(value) => (existing = value)}
          />
        {/if}
        <span class={label}>{t('worktree.new.folder')}</span>
        <!-- Its icon 12 px in, where the From select's glyph and the Name's words start; Copy 4 px
             from its end, in its middle. -->
        <div
          class="flex h-8 min-w-0 items-center gap-2 rounded-md bg-control pr-1 pl-3 text-label"
          data-worktree-folder
        >
          <Folder size={16} class="shrink-0 text-muted" />
          <!-- Cut on the left, where it says least: the worktree's own folder stays in sight. -->
          <Tip text={parentCut || ownCut ? visibleText(folder) : ''}>
            {#snippet children({ props })}
              <span {...props} class="flex min-w-0 flex-1" bind:contentRect={pathBox} data-worktree-path>
                <!-- Cut, it stands at the path's start, the ellipsis right after the icon's gap as the
                     From select's words do; what a cut by whole names leaves goes after the name. -->
                <CutText
                  text={visibleText(folderParts.parent)}
                  at="start"
                  align="start"
                  room={parentRoom}
                  bind:cut={parentCut}
                  class="text-faint"
                />
                <!-- Whole while its parent gives way: not even a hair of the parent's shrinking is its. -->
                <span class="flex max-w-full min-w-0 shrink-0" bind:contentRect={ownBox}>
                  <CutText
                    text={visibleText(folderParts.own)}
                    bind:cut={ownCut}
                    class="font-medium text-fg"
                  />
                </span>
              </span>
            {/snippet}
          </Tip>
          <CopyButton text={folder} label={t('worktree.new.copyPath')} size="sm" />
        </div>
      </div>
      {#if !plan.trusted}
        <div class="flex items-center gap-3" data-worktree-untrusted>
          <span class="min-w-0 flex-1 text-attention">{t('worktree.new.untrusted')}</span>
          <Button size="sm" onclick={() => worktrees.reviewTrust()}>{t('worktree.new.review')}</Button>
        </div>
      {/if}
      {#if prompt?.error}
        <p class="text-error" role="alert">
          {t('worktree.new.error', { message: visibleText(prompt.error.message) })}
        </p>
      {/if}
    </form>
  {/if}
  {#snippet aside()}
    {#if plan !== null && plan.problem === null && prompt?.request.chat}
      <Checkbox size="sm" checked={chat} onchange={(on) => (chat = on)} data-worktree-chat>
        {t('worktree.new.chat')}
      </Checkbox>
    {/if}
  {/snippet}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={close}>{t('ui.cancel')}</Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      hint="Enter"
      busy={prompt?.busy === true && plan !== null}
      why={waits}
      disabled={!valid || plan?.trusted !== true}
    >
      {t('worktree.new.create')}
    </Button>
  {/snippet}
</Dialog>
