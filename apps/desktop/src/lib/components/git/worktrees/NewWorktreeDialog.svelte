<script lang="ts">
  // "New worktree" (docs/design/redesign/git.md 2.9; ADR 0010): a branch, new or existing, in a folder of
  // its own, with the files it copies and the command its first chat runs (Settings › Projects). Git
  // runs the repository's hooks, so Create waits for the project's trust; nothing is made before the
  // click.
  import { untrack } from 'svelte';
  import {
    Button,
    Dialog,
    ErrorState,
    Field,
    Input,
    LoadingState,
    Segmented,
    Select,
  } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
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
      request = asked;
      planned = read.branch;
      mode = choice.mode;
      name = choice.name;
      base = choice.base;
      existing = choice.existing;
    });
  });

  let names = $derived((plan?.bases ?? []).map((b) => b.name));
  let bases = $derived([
    ...(base !== null && !names.includes(base) ? [{ value: base, label: base.slice(0, 7) }] : []),
    ...names.map((value) => ({ value, label: visibleText(value) })),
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

  const close = () => worktrees.cancelCreate();
  function create(event: SubmitEvent) {
    event.preventDefault();
    if (!valid || !plan?.trusted) return;
    void worktrees.confirmCreate({ kind: mode, name: branch }, mode === 'new' ? (base ?? '') : branch);
  }
</script>

<Dialog {open} title={t('worktree.new.title')} busy={prompt?.busy === true && plan !== null} onclose={close}>
  {#if plan === null && prompt?.error}
    <ErrorState scale="row" text={visibleText(prompt.error.message)} />
  {:else if plan === null}
    <LoadingState scale="row" />
  {:else if plan.problem !== null}
    <p class="text-muted">{t('worktree.new.problem', { reason: problemText(plan.problem, t) })}</p>
    {#if plan.problemDetail}<p class="text-label text-faint">{visibleText(plan.problemDetail)}</p>{/if}
  {:else}
    <form id={form} class="grid gap-4" onsubmit={create} data-worktree-create>
      <div class="flex items-center justify-between gap-3">
        <span>{t('worktree.new.branch')}</span>
        <Segmented
          value={mode}
          label={t('worktree.new.branch')}
          items={[
            { value: 'new', label: t('worktree.new.new') },
            { value: 'existing', label: t('worktree.new.existing') },
          ]}
          onchange={(next) => (mode = next)}
        />
      </div>
      {#if mode === 'new'}
        <Field label={t('worktree.new.name')} {error}>
          {#snippet children({ id, describedby, invalid })}
            <Input
              bind:value={() => name, (text) => (name = dashed(text))}
              {id}
              {invalid}
              maxlength={255}
              aria-describedby={describedby}
              data-worktree-branch
            />
          {/snippet}
        </Field>
        <div class="flex min-w-0 items-center justify-between gap-3">
          <span class="shrink-0">{t('worktree.new.from')}</span>
          <Select
            value={base}
            label={t('worktree.new.from')}
            items={bases}
            width={260}
            onchange={(value) => (base = value)}
          />
        </div>
      {:else}
        <div class="flex min-w-0 items-center justify-between gap-3">
          <span class="shrink-0">{t('worktree.new.existing')}</span>
          <Select
            value={existing}
            label={t('worktree.new.existing')}
            items={free}
            width={260}
            empty={t('worktree.new.none')}
            onchange={(value) => (existing = value)}
          />
        </div>
      {/if}
      <div class="grid gap-1 text-label text-faint">
        <span class="block truncate" data-worktree-path>{visibleText(folderFor(plan, branch))}</span>
        {#if plan.includesTotal > 0}
          {@const more = plan.includesTotal - plan.includes.length}
          <span class="wrap-anywhere">
            {t('worktree.new.copies', { files: plan.includes.map(visibleText).join(', ') })}
            {#if more > 0}{t('worktree.remove.more', { count: more })}{/if}
          </span>
        {/if}
        {#if plan.run}
          <!-- With its first chat, after the worktree's own trust (git-profiles.md 6.16). -->
          <span class="flex min-w-0 gap-1" data-worktree-runs>
            <span class="shrink-0">{t('worktree.new.runs')}</span>
            <span class="mono min-w-0 truncate">{visibleText(plan.run)}</span>
          </span>
        {/if}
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
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={close}>{t('ui.cancel')}</Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      busy={prompt?.busy === true && plan !== null}
      disabled={!valid || plan?.trusted !== true}
    >
      {t('worktree.new.create')}
    </Button>
  {/snippet}
</Dialog>
