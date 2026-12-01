<script lang="ts">
  // Where New chat's chat starts, as plates in the head of its card ("project / branch"). The
  // project's plate opens the projects (with a field to find one from nine on; a project shows the
  // strongest mark of its chats, as the side bar does), under a line where the chat starts in the
  // picked one, then "Add project" under another; the branch's plate opens where it starts alone.
  // Where it starts: the project's folder on its branch, its worktrees with their folders (or that
  // they are being read, or why they could not be), and "New worktree", disabled with the reason
  // where the folder has no repository. While a name is typed only the projects are listed. A pick
  // is the draft's: it chooses where this one chat starts. A plate that gives way keeps the first
  // characters of its name. A project, and its own folder, is its square, as on the rail.
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { Button, PickList, Popover, ProjectMark, StateMark, Tip } from '$lib/components/ui';
  import type { ChatMark } from '$lib/attention/marks';
  import { Branch, Check, Plus } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { matchRanges } from '$lib/chat/composer';
  import { pathKey } from '$lib/git/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import { madeLook, type ProjectLook } from '$lib/projects/look';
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
    look = madeLook,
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
    project: ProjectRow;
    /** The picked project's worktrees. */
    worktrees: readonly Worktree[];
    /** The picked worktree; null: the project's own folder. */
    worktree: Worktree | null;
    /** The branch the project's folder is on; null: not known, or no repository. */
    head?: string | null;
    /** The strongest mark of a project's chats. */
    mark?: (id: ProjectId) => ChatMark | null;
    /** How a project is drawn; without the user's pick, as it is made from its name and folder. */
    look?: (project: ProjectRow) => ProjectLook;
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
  /** The plate shows the project's square: the project's own, or where it starts is its folder. */
  let squared = $derived(projectsShown || (!worktree && head === null));
  /** Rows in sight over Add project, which stays at the list's foot while the others scroll. */
  const ROWS = 8;
  /** How high the list stands; null: as high as its rows, while no more than `ROWS` (and one) are. */
  let listPx = $state<number | null>(null);

  /**
   * `{@attach endAtRow}` on the list: it ends at a row's foot, its rows of two lines and the words
   * and line between its groups whatever they are. Over Add project `ROWS` show; while a name is
   * typed, or in the branch's list, one more row takes Add project's room. Fewer show where the
   * window leaves the popover less room (the plates stand in New chat's card, mid-page): no row is
   * cut.
   */
  const endAtRow: Attachment<HTMLElement> = (list) => {
    const panel = list.closest<HTMLElement>('[data-overlay="popover"]');
    const fit = () => {
      const adds = [...list.querySelectorAll<HTMLElement>('[data-pick-add]')];
      const rows = [...list.querySelectorAll<HTMLElement>('[data-pick-row]:not([data-pick-add])')];
      // The popover comes in scaled: what is on screen, back to the list's own size.
      const box = list.getBoundingClientRect();
      const scale = box.height / parseFloat(getComputedStyle(list).height) || 1;
      const footOf = (row: HTMLElement) =>
        (row.getBoundingClientRect().bottom - box.top) / scale + list.scrollTop;
      const under = adds.reduce((sum, add) => sum + add.getBoundingClientRect().height / scale, 0);
      let shown = Math.min(rows.length, ROWS + (adds.length > 0 ? 0 : 1));
      // The room the window leaves the popover (its placement's), less what is not the list.
      const room = panel
        ? parseFloat(getComputedStyle(panel).getPropertyValue('--bits-popover-content-available-height'))
        : Number.NaN;
      if (panel && Number.isFinite(room)) {
        const others = panel.offsetHeight - list.offsetHeight;
        while (shown > 1 && footOf(rows[shown - 1] as HTMLElement) + under > room - others) shown--;
      }
      const last = rows[shown - 1];
      if (!last || shown === rows.length) {
        listPx = null;
        return;
      }
      const foot = footOf(last);
      // Nothing is laid out (no window): the list keeps its rows.
      listPx = foot > 0 ? foot + under : null;
    };
    fit();
    // Rows come and go as a name is typed and the worktrees are read; the popover's room comes once
    // it is placed, and changes with the window.
    const watch = new MutationObserver(fit);
    watch.observe(list, { childList: true, subtree: true });
    const sized = typeof ResizeObserver === 'undefined' || !panel ? null : new ResizeObserver(fit);
    sized?.observe(panel as HTMLElement);
    window.addEventListener('resize', fit);
    return () => {
      watch.disconnect();
      sized?.disconnect();
      window.removeEventListener('resize', fit);
    };
  };
  /** The name is longer than the plate's room: it is in the tooltip. */
  const cut = new Cut();
  /** A plate that gives way keeps this many characters of its name, or all of a shorter one. */
  const KEEP = 6;

  /** `{@attach keep(text)}` on a plate's name: the least its column takes (`--keep`). */
  function keep(text: string): Attachment<HTMLElement> {
    return (name) => {
      void text;
      const look = () =>
        name.parentElement?.style.setProperty('--keep', `min(${KEEP}ch, ${name.scrollWidth}px)`);
      look();
      if (typeof ResizeObserver === 'undefined') return;
      const watch = new ResizeObserver(look);
      watch.observe(name);
      return () => watch.disconnect();
    };
  }

  /**
   * Where a worktree's folder is: from the project's folder when inside it; else its path, of which a
   * long one keeps its last two folders (the whole path is the line's tooltip).
   */
  function folderOf(path: string): string {
    const base = project.path.replace(/[\\/]+$/u, '');
    if (base !== '' && pathKey(path).startsWith(`${pathKey(base)}/`))
      return path.slice(base.length).replace(/^[\\/]+/u, '');
    const parts = path.split(/[\\/]+/u).filter(Boolean);
    const sep = path.includes('\\') ? '\\' : '/';
    return parts.length > 3 ? ['…', ...parts.slice(-2)].join(sep) : path;
  }

  function pick(run: () => void): void {
    open = false;
    run();
  }
</script>

{#snippet ownSquare()}{@render square(project, 16)}{/snippet}

{#snippet square(row: ProjectRow, size: 16 | 20)}
  {@const shown = look(row)}
  <ProjectMark glyph={shown.glyph} letters={shown.letters} color={shown.color} emoji={shown.emoji} {size} />
{/snippet}

<!-- The check's place is kept on every row: the marks stand in one column. -->
{#snippet checked(on: boolean)}
  {#if on}<Check size={16} class="text-fg" />{:else}<span class="w-4 shrink-0" aria-hidden="true"></span>{/if}
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={cut.value ? label : ''}>
        {#snippet children({ props: tip })}
          <!-- In the head of New chat's card, 9 px into its 14: 4 round. -->
          <Button
            {...props}
            {...tip}
            variant="ghost"
            size="sm"
            icon={squared ? undefined : Branch}
            chevron
            corner="xs"
            class="shrink"
            aria-label={projectsShown
              ? t('home.project.chip', { project: label })
              : t('home.start.chip', { place: label })}
            data-chip={part}
            data-measure="{part}-plate"
          >
            {#snippet leading()}{@render square(project, 16)}{/snippet}
            <!-- It gives way to its first characters, never to its chevron alone. -->
            <span class="grid max-w-[200px] grid-cols-[minmax(var(--keep),max-content)]" style="--keep: 0px">
              <span class="min-w-0 truncate leading-normal" {@attach cut.attach} {@attach keep(label)}>
                {label}
              </span>
            </span>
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
      <PickList.List max={listPx} class="has-data-pick-add:scroll-pb-20" {@attach endAtRow}>
        {#if projectsShown && shown.length > 0}
          <PickList.Group label={t('home.project')}>
            {#each shown as row (row.id)}
              <PickList.Item
                value={row.id}
                label={row.name}
                match={matchRanges(row.name, typed)}
                sub={row.path}
                onselect={() => pick(() => onproject(row.id))}
              >
                {#snippet leading()}{@render square(row, 20)}{/snippet}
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
          <!-- Between the projects and where to start in the picked one: a line as Add project's. -->
          {#if projectsShown && shown.length > 0}
            <div class="my-1.5 h-px bg-line" aria-hidden="true" data-project-line></div>
          {/if}
          <PickList.Group label={t('home.start', { project: project.name })}>
            <PickList.Item
              value={FOLDER}
              label={head ?? t('home.start.folder')}
              sub={head === null ? undefined : t('home.start.folder')}
              icon={head === null ? undefined : Branch}
              leading={head === null ? ownSquare : undefined}
              onselect={() => pick(() => onworktree(null))}
            >
              {#snippet right()}{@render checked(!worktree)}{/snippet}
            </PickList.Item>
            {#each worktrees as w (w.id)}
              <PickList.Item
                value={w.id}
                label={shortBranch(w.branch)}
                icon={Branch}
                onselect={() => pick(() => onworktree(w.id))}
              >
                {#snippet sub()}
                  <Tip text={visibleText(w.path)}>
                    {#snippet children({ props })}
                      <span {...props}>
                        {visibleText(t('home.start.worktree', { folder: folderOf(w.path) }))}
                      </span>
                    {/snippet}
                  </Tip>
                {/snippet}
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
            <!-- One more place to start in: it closes the group, as quiet as a row that makes one. -->
            <PickList.Item
              value={NEW_WORKTREE}
              label={t('home.project.newWorktree')}
              sub={newWorktreeWhy ?? undefined}
              icon={Plus}
              muted
              disabled={newWorktreeWhy !== null}
              onselect={() => pick(onnewworktree)}
            >
              {#snippet right()}{@render checked(false)}{/snippet}
            </PickList.Item>
          </PickList.Group>
        {/if}
        {#if projectsShown}<PickList.Empty />{/if}
        {#if typed === '' && projectsShown}
          <PickList.Add label={t('home.project.add')} onselect={() => pick(onadd)} />
        {/if}
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
