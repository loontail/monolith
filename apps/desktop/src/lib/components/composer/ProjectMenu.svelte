<script lang="ts">
  // New chat's project chip and its list: the projects,
  // with a field to find one from nine on; under the picked one its worktrees, which a chat can start
  // in (or that they are being read, or why they could not be); under a line "New worktree", disabled
  // with the reason where the folder has no repository, and "Add project". While a name is typed only
  // the projects are listed. A pick is the draft's: it chooses where this one chat starts.
  import { untrack } from 'svelte';
  import { Button, PickList, Popover, Tip } from '$lib/components/ui';
  import { Branch, Check, Folder } from '$lib/components/ui/icons';
  import { matchRanges } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId, Worktree, WorktreeId } from '$lib/runtime/types';
  import { shortBranch } from '$lib/worktrees/model';
  import { Cut } from './cut.svelte';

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
    worktreesState = null,
    newWorktreeWhy = null,
    disabled = false,
    side = 'bottom',
    onproject,
    onworktree,
    onnewworktree,
    onretryworktrees,
    onadd,
    onopen,
  }: {
    projects: readonly ProjectRow[];
    project: ProjectRow;
    /** The picked project's worktrees. */
    worktrees: readonly Worktree[];
    /** The picked worktree; null: the project's own folder. */
    worktree: Worktree | null;
    /** The worktrees are being read, or why they could not be. */
    worktreesState?: 'loading' | { message: string } | null;
    /** Why no worktree can be made of the project's folder; null: it can. */
    newWorktreeWhy?: string | null;
    disabled?: boolean;
    side?: 'top' | 'bottom';
    onproject: (id: ProjectId) => void;
    onworktree: (id: WorktreeId | null) => void;
    onnewworktree: () => void;
    onretryworktrees: () => void;
    onadd: () => void;
    /** The list opened: what it shows may be read. */
    onopen?: () => void;
  } = $props();

  const t = i18n.t;
  /** A field to find one with from this many on. */
  const FIND_FROM = 9;
  const NEW_WORKTREE = 'project.newWorktree';

  let open = $state(false);
  let query = $state('');
  $effect(() => {
    if (!open) query = '';
    else untrack(() => onopen?.());
  });
  let typed = $derived(query.trim());
  let shown = $derived(
    typed === '' ? projects : projects.filter((p) => p.name.toLowerCase().includes(typed.toLowerCase())),
  );
  let label = $derived(worktree ? `${project.name}, ${shortBranch(worktree.branch)}` : project.name);
  /** The rows that add, under one line at the foot of the list while nothing is typed. */
  let adds = $derived(project.missing ? 1 : 2);
  /**
   * Eight rows under the words of the group, and the rows that add; while a name is typed, rows in
   * their place. The list ends at a row's foot and keeps about its height (a popover over its chip
   * does not move under it).
   */
  let listPx = $derived(
    PickList.listPx(typed === '' ? { rows: 8, labels: 1, adds } : { rows: 8 + adds, labels: 1 }),
  );
  /** The name is longer than the chip's room: it is in the tooltip. */
  const cut = new Cut();

  function pick(run: () => void): void {
    open = false;
    run();
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={cut.value ? label : ''}>
        {#snippet children({ props: tip })}
          <Button
            {...props}
            {...tip}
            variant="outline"
            size="chip"
            icon={worktree ? Branch : Folder}
            chevron
            class="min-w-0 shrink"
            aria-label={t('home.project.chip', { project: label })}
            data-chip="project"
            data-measure="project-chip"
          >
            <span
              class="max-w-[160px] min-w-0 truncate @max-[640px]/composer:max-w-[110px]"
              {@attach cut.attach}
            >
              {label}
            </span>
          </Button>
        {/snippet}
      </Tip>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content width={300} {side} align="start" label={t('home.project')}>
    <PickList.Root label={t('home.project')} bind:value={query}>
      {#if projects.length >= FIND_FROM}
        <PickList.Field placeholder={t('home.project.find')} />
      {/if}
      <PickList.List max={listPx} class="has-data-pick-add:scroll-pb-20">
        {#if shown.length > 0}
          <PickList.Group label={t('home.project')}>
            {#each shown as row (row.id)}
              <PickList.Item
                value={row.id}
                label={row.name}
                match={matchRanges(row.name, typed)}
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
                      <span class="flex items-center pl-[26px]"><Branch size={16} /></span>
                    {/snippet}
                    {#snippet right()}
                      {#if worktree?.id === w.id}<Check size={16} class="text-fg" />{/if}
                    {/snippet}
                  </PickList.Item>
                {/each}
                {#if worktreesState === 'loading' && worktrees.length === 0}
                  <PickList.Loading />
                {:else if worktreesState && worktreesState !== 'loading'}
                  <PickList.Failed
                    value="project.worktrees.retry"
                    text={worktreesState.message}
                    onretry={onretryworktrees}
                  />
                {/if}
              {/if}
            {/each}
          </PickList.Group>
        {/if}
        <PickList.Empty />
        {#if typed === ''}
          <!-- One block under one line, in view while the projects scroll. -->
          <div class="sticky bottom-0">
            {#if !project.missing}
              <PickList.Add
                value={NEW_WORKTREE}
                label={t('home.project.newWorktree')}
                disabled={newWorktreeWhy !== null}
                why={newWorktreeWhy ?? undefined}
                onselect={() => pick(onnewworktree)}
              />
            {/if}
            <PickList.Add label={t('home.project.add')} onselect={() => pick(onadd)} />
          </div>
        {/if}
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
