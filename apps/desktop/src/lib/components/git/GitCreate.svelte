<script lang="ts">
  // The Git tab of a project whose folder has no repository: one button makes it, another clones
  // into the folder, and under them how it will be made, open: its first branch, the user's own
  // (`init.defaultBranch`) until another name is typed.
  import { Button, Input, Pressable } from '$lib/components/ui';
  import { ChevronDown, ChevronRight, FolderGit2 } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitDialogs } from '$lib/git';
  import { validName } from '$lib/git/names';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';

  let { projectId }: { projectId: string } = $props();
  const t = i18n.t;
  const id = $props.id();
  /** Where the path stands in the sentence about it. */
  const MARK = '\u{E000}';

  let project = $derived(git.project(projectId));
  let name = $derived(visibleText(app.project(projectId)?.name ?? ''));
  let path = $derived(visibleText(app.project(projectId)?.path ?? ''));
  let [before = '', after = ''] = $derived(t('git.create.nothing', { path: MARK }).split(MARK));

  let open = $state(true);
  let first = $state.raw<{ name: string; configured: boolean } | null>(null);
  let branch = $state('');
  let typed = $state(false);
  $effect(() => {
    const asked = projectId;
    void git.firstBranch(asked).then((found) => {
      if (asked !== projectId || !found) return;
      first = found;
      if (!typed) branch = found.name;
    });
  });
  let wrong = $derived(branch.trim() !== '' && !validName(branch.trim()));

  function create() {
    if (wrong) return;
    const named = branch.trim();
    void git.createRepository(projectId, named === '' ? null : named);
  }
</script>

<div
  class="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3.5 overflow-y-auto px-6 pb-[60px] text-center"
  role="status"
  data-state-view="empty"
  data-git-state="none"
>
  <FolderGit2 size={32} class="shrink-0 text-faint" />
  <div class="max-w-full text-dialog wrap-anywhere">
    {t('git.create.title', { project: name })}
  </div>
  <div class="max-w-[460px] text-muted wrap-anywhere">
    {before}<span class="font-mono text-label">{path}</span>{after}
  </div>
  <div class="flex flex-wrap items-center justify-center gap-2">
    <Button
      variant="primary"
      busy={project.busy === 'create'}
      why={wrong ? t('git.dialog.badName') : undefined}
      onclick={create}
      data-git-create
    >
      {t('git.state.create')}
    </Button>
    <Button onclick={() => gitDialogs.open({ kind: 'clone', projectId })}>{t('git.state.clone')}</Button>
  </div>
  <div
    class="mt-1.5 grid w-[540px] max-w-full rounded-md border border-line text-left surface-card [--field:var(--ground)]"
    data-git-create-how
  >
    <Pressable
      class="flex h-[38px] items-center gap-2 rounded-md px-3 text-row text-muted over:text-fg"
      aria-expanded={open}
      aria-controls={open ? `${id}-how` : undefined}
      onclick={() => (open = !open)}
    >
      {#if open}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
      {t('git.create.how')}
    </Pressable>
    {#if open}
      <div id="{id}-how" class="flex min-h-11 items-center gap-2.5 border-t border-line px-3 py-1.5 text-row">
        <label for="{id}-branch" class="w-[150px] shrink-0 text-muted">{t('git.create.firstBranch')}</label>
        <Input
          id="{id}-branch"
          size="xs"
          class="w-[120px] shrink-0"
          bind:value={() => branch, (text) => ((branch = text), (typed = true))}
          placeholder={first?.name ?? 'main'}
          invalid={wrong}
          aria-describedby="{id}-branch-note"
          maxlength={255}
        />
        <span
          id="{id}-branch-note"
          class={['min-w-0 truncate text-caption', wrong ? 'text-error' : 'text-faint']}
          aria-live="polite"
        >
          {wrong
            ? t('git.dialog.badName')
            : first?.configured && branch.trim() === first.name
              ? t('git.create.fromSettings')
              : ''}
        </span>
      </div>
    {/if}
  </div>
</div>
