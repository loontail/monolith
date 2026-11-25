<script lang="ts">
  // New chat's project chip and its list (docs/design/redesign/chat.md 2.1, 2.10, H16): the projects,
  // with a field to find one from nine on; under the picked one its worktrees, which a chat can start
  // in; "New worktree" and "Add project" last. A pick is the draft's: it chooses where this one chat
  // starts.
  import { Button, PickList, Popover } from '$lib/components/ui';
  import { Branch, Check, Folder, Plus } from '$lib/components/ui/icons';
  import { matchRanges } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId, Worktree, WorktreeId } from '$lib/runtime/types';
  import { shortBranch } from '$lib/worktrees/model';

  interface ProjectRow {
    id: ProjectId;
    name: string;
    missing: boolean;
  }

  let {
    projects,
    project,
    worktrees,
    worktree,
    disabled = false,
    side = 'bottom',
    onproject,
    onworktree,
    onnewworktree,
    onadd,
  }: {
    projects: readonly ProjectRow[];
    project: ProjectRow;
    /** The picked project's worktrees. */
    worktrees: readonly Worktree[];
    /** The picked worktree; null: the project's own folder. */
    worktree: Worktree | null;
    disabled?: boolean;
    side?: 'top' | 'bottom';
    onproject: (id: ProjectId) => void;
    onworktree: (id: WorktreeId | null) => void;
    onnewworktree: () => void;
    onadd: () => void;
  } = $props();

  const t = i18n.t;
  /** A field to find one with from this many on. */
  const FIND_FROM = 9;
  const NEW_WORKTREE = 'project.newWorktree';

  let open = $state(false);
  let query = $state('');
  $effect(() => {
    if (!open) query = '';
  });
  let shown = $derived(
    query.trim() === ''
      ? projects
      : projects.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())),
  );
  let label = $derived(worktree ? `${project.name}, ${shortBranch(worktree.branch)}` : project.name);

  function pick(run: () => void): void {
    open = false;
    run();
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger {disabled}>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="outline"
        size="chip"
        icon={worktree ? Branch : Folder}
        chevron
        class="min-w-0"
        aria-label={t('home.project.chip', { project: label })}
        data-chip="project"
        data-measure="project-chip"
      >
        <span class="max-w-[160px] min-w-0 truncate @max-[640px]/composer:max-w-[110px]">{label}</span>
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content width={300} {side} align="start" label={t('home.project')}>
    <PickList.Root label={t('home.project')} bind:value={query}>
      {#if projects.length >= FIND_FROM}
        <PickList.Field placeholder={t('home.project.find')} />
      {/if}
      <PickList.List max={360}>
        <PickList.Group label={t('home.project')}>
          {#each shown as row (row.id)}
            <PickList.Item
              value={row.id}
              label={row.name}
              match={matchRanges(row.name, query.trim())}
              icon={Folder}
              onselect={() => pick(() => onproject(row.id))}
            >
              {#snippet right()}
                {#if row.missing}<span class="text-attention">{t('home.project.missing')}</span>{/if}
                {#if row.id === project.id && !worktree}<Check size={16} class="text-fg" />{/if}
              {/snippet}
            </PickList.Item>
            {#if row.id === project.id}
              {#each worktrees as w (w.id)}
                <PickList.Item
                  value={w.id}
                  label={shortBranch(w.branch)}
                  onselect={() => pick(() => onworktree(w.id))}
                >
                  {#snippet leading()}
                    <span class="flex items-center pl-[26px]"><Branch size={15} /></span>
                  {/snippet}
                  {#snippet right()}
                    {#if worktree?.id === w.id}<Check size={16} class="text-fg" />{/if}
                  {/snippet}
                </PickList.Item>
              {/each}
            {/if}
          {/each}
        </PickList.Group>
        <PickList.Empty />
        {#if !project.missing}
          <PickList.Item
            value={NEW_WORKTREE}
            label={t('home.project.newWorktree')}
            icon={Plus}
            onselect={() => pick(onnewworktree)}
          />
        {/if}
        <PickList.Add label={t('home.project.add')} onselect={() => pick(onadd)} />
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
