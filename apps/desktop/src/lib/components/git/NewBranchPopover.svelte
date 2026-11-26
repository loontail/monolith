<script lang="ts">
  // A new branch at a commit, checked out (docs/design/redesign/git.md 2.9). Uncommitted changes come
  // along, as git carries them.
  import { Button, Input, Popover } from '$lib/components/ui';
  import { dashed, validName } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  interface Props {
    repo: RepoState;
    open?: boolean;
    /** The commit it starts at; null: HEAD. */
    start?: string | null;
    /** What that is called. */
    from: string;
    anchor: HTMLElement | null;
    align?: 'start' | 'center' | 'end';
    offset?: number;
  }

  let {
    repo,
    open = $bindable(false),
    start = null,
    from,
    anchor,
    align = 'start',
    offset = 4,
  }: Props = $props();
  const t = i18n.t;
  const id = $props.id();

  let name = $state('');
  $effect(() => {
    if (!open) return;
    name = '';
    if (!repo.refs) void repo.needRefs();
  });

  let error = $derived.by(() => {
    if (name === '') return null;
    if (!validName(name)) return t('git.dialog.badName');
    return repo.refs?.locals.some((b) => b.name === name) ? t('git.dialog.takenBranch') : null;
  });

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (name === '' || error !== null) return;
    // Closing ends what asked for it, and its props with it.
    const [target, at, branch] = [repo, start, name];
    open = false;
    await target.branch(branch, at);
  }
</script>

<Popover.Root bind:open>
  <Popover.Content
    width={300}
    pad="info"
    {anchor}
    {align}
    {offset}
    label={t('git.dialog.newBranch')}
    data-git-new-branch
  >
    <form class="grid gap-2" onsubmit={create}>
      <div class="flex items-center gap-2">
        <Input
          bind:value={() => name, (text) => (name = dashed(text))}
          size="xs"
          placeholder={t('git.dialog.branchName')}
          aria-label={t('git.dialog.branchName')}
          aria-describedby={id}
          invalid={error !== null}
          maxlength={255}
        />
        <Button type="submit" variant="primary" size="sm" disabled={name === '' || error !== null}>
          {t('git.dialog.create')}
        </Button>
      </div>
      <p
        {id}
        class={cn('truncate text-label', error === null ? 'text-faint' : 'text-error')}
        aria-live="polite"
      >
        {error ?? t('git.dialog.from', { from })}
      </p>
    </form>
  </Popover.Content>
</Popover.Root>
