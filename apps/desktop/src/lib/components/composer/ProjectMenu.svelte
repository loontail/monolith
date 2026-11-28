<script lang="ts">
  // Where New chat's chat starts, as plates in its header after "New chat in". The
  // project's plate opens the projects (with a field to find one from nine on), then where the chat
  // starts in the picked one, then "New worktree" and "Add project" under a line (a project shows the
  // strongest mark of its chats, as the side bar does); the branch's plate
  // opens where it starts alone: the project's folder on its branch, its worktrees (or that they are
  // being read, or why they could not be), and "New worktree", disabled with the reason where the
  // folder has no repository. While a name is typed only the projects are listed. A pick is the
  // draft's: it chooses where this one chat starts.
  import { untrack } from 'svelte';
  import { Button, PickList, Popover, StateMark, Tip } from '$lib/components/ui';
  import type { ChatMark } from '$lib/attention/marks';
  import { Branch, Check, Folder } from '$lib/components/ui/icons';
  import { matchRanges } from '$lib/chat/composer';
  import { baseName } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId, Worktree, WorktreeId } from '$lib/runtime/types';
  import { shortBranch } from '$lib/worktrees/model';
  import { Cut } from './cut.svelte';

  interface ProjectRow {
    id: ProjectId;
    name: string;
    path: string;
    missing: boolean;
  }

  let {
    part,
    projects,
    project,
    worktrees,
    worktree,
    head = null,
    mark = () => null,
    worktreesState = null,
    newWorktreeWhy = null,
    disabled = false,
    onproject,
    onworktree,
    onnewworktree,
    onretryworktrees,
    onadd,
    onopen,
  }: {
    /** The project's plate, or the branch's (where in the project). */
    part: 'project' | 'start';
    projects: readonly ProjectRow[];
    project: Omit<ProjectRow, 'path'>;
    /** The picked project's worktrees. */
    worktrees: readonly Worktree[];
    /** The picked worktree; null: the project's own folder. */
    worktree: Worktree | null;
    /** The branch the project's folder is on; null: not known, or no repository. */
    head?: string | null;
    /** The strongest mark of a project's chats. */
    mark?: (id: ProjectId) => ChatMark | null;
    /** The worktrees are being read, or why they could not be. */
    worktreesState?: 'loading' | { message: string } | null;
    /** Why no worktree can be made of the project's folder; null: it can. */
    newWorktreeWhy?: string | null;
    disabled?: boolean;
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
  const FOLDER = 'project.folder';

  let open = $state(false);
  let query = $state('');
  $effect(() => {
    if (!open) query = '';
    else untrack(() => onopen?.());
  });
  let projectsShown = $derived(part === 'project');
  let typed = $derived(projectsShown ? query.trim() : '');
  let shown = $derived(
    typed === '' ? projects : projects.filter((p) => p.name.toLowerCase().includes(typed.toLowerCase())),
  );
  /** Where the chat starts: its worktree's branch, else the folder's. */
  let place = $derived(worktree ? shortBranch(worktree.branch) : (head ?? t('home.start.folder')));
  let label = $derived(projectsShown ? project.name : place);
  /** The name is longer than the plate's room: it is in the tooltip. */
  const cut = new Cut();

  function pick(run: () => void): void {
    open = false;
    run();
  }
</script>

<!-- The check's place is kept on every row: the marks stand in one column. -->
{#snippet checked(on: boolean)}
  {#if on}<Check size={16} class="text-fg" />{:else}<span class="w-4 shrink-0" aria-hidden="true"></span>{/if}
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={cut.value ? label : ''}>
        {#snippet children({ props: tip })}
          <Button
            {...props}
            {...tip}
            variant="ghost"
            size="sm"
            icon={projectsShown || (!worktree && head === null) ? Folder : Branch}
            chevron
            class="min-w-0 shrink"
            aria-label={projectsShown
              ? t('home.project.chip', { project: label })
              : t('home.start.chip', { place: label })}
            data-chip={part}
            data-measure="{part}-plate"
          >
            <span class="max-w-[200px] min-w-0 truncate" {@attach cut.attach}>{label}</span>
          </Button>
        {/snippet}
      </Tip>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    width={320}
    side="bottom"
    align="start"
    label={projectsShown ? t('home.project') : t('home.start', { project: project.name })}
  >
    <PickList.Root
      label={projectsShown ? t('home.project') : t('home.start', { project: project.name })}
      bind:value={query}
    >
      {#if projectsShown && projects.length >= FIND_FROM}
        <PickList.Field placeholder={t('home.project.find')} />
      {/if}
      <PickList.List max={420} class="has-data-pick-add:scroll-pb-20">
        {#if projectsShown && shown.length > 0}
          <PickList.Group label={t('home.project')}>
            {#each shown as row (row.id)}
              <PickList.Item
                value={row.id}
                label={row.name}
                match={matchRanges(row.name, typed)}
                sub={row.path}
                icon={Folder}
                onselect={() => pick(() => onproject(row.id))}
              >
                {#snippet right()}
                  {@const state = mark(row.id)}
                  {#if row.missing}<span class="text-attention">{t('home.project.missing')}</span>{/if}
                  {#if state}<StateMark {state} class="w-3" />{/if}
                  {@render checked(row.id === project.id)}
                {/snippet}
              </PickList.Item>
            {/each}
          </PickList.Group>
        {/if}
        {#if typed === '' && !project.missing}
          <PickList.Group label={t('home.start', { project: project.name })}>
            <PickList.Item
              value={FOLDER}
              label={head ?? t('home.start.folder')}
              sub={head === null ? undefined : t('home.start.folder')}
              icon={head === null ? Folder : Branch}
              onselect={() => pick(() => onworktree(null))}
            >
              {#snippet right()}{@render checked(!worktree)}{/snippet}
            </PickList.Item>
            {#each worktrees as w (w.id)}
              <PickList.Item
                value={w.id}
                label={shortBranch(w.branch)}
                sub={t('home.start.worktree', { folder: baseName(w.path) })}
                icon={Branch}
                onselect={() => pick(() => onworktree(w.id))}
              >
                {#snippet right()}{@render checked(worktree?.id === w.id)}{/snippet}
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
          </PickList.Group>
        {/if}
        {#if projectsShown}<PickList.Empty />{/if}
        {#if typed === ''}
          <!-- One block under one line, in view while the rows scroll. -->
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
            {#if projectsShown}
              <PickList.Add label={t('home.project.add')} onselect={() => pick(onadd)} />
            {/if}
          </div>
        {/if}
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
