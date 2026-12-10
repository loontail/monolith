<script lang="ts">
  // Where in its project New chat's chat starts, as a plate under the card, first among the plates
  // ("Starts in: main", the branch or the picked worktree's), that opens over the card the places to
  // start in: the project's folder on its branch, its worktrees with their folders (or that they are
  // being read, or why they could not be), and "New worktree", disabled with the reason where the
  // folder has no repository. A pick is the draft's: it chooses where this one chat starts. The plate
  // is words only, as the others are, and gives way before them: in a narrow card it says where alone
  // ("main", `NARROW.start`), then it is cut; its tooltip then says it whole. In
  // the list the project's own folder, where it has no branch to name (no repository, or several in
  // it, the count said under it), is the project's square, as on the rail.
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { CutText, PickList, Plate, Popover, ProjectMark, Tip } from '$lib/components/ui';
  import { Branch, Check, Plus } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { pathKey } from '$lib/git/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '$lib/sizes';
  import { madeLook, type ProjectLook } from '$lib/projects/look';
  import type { Worktree, WorktreeId } from '$lib/runtime/types';
  import { shortBranch } from '$lib/worktrees/model';
  import { pickerBox } from './picker';
  import { composerWidth, NARROW } from './width';

  let {
    project,
    worktrees,
    worktree,
    head = null,
    repositories = 0,
    look,
    worktreesState = null,
    newWorktreeWhy = null,
    disabled = false,
    onworktree,
    onnewworktree,
    onretryworktrees,
    onopen,
  }: {
    /** The project the chat starts in. */
    project: { name: string; path: string };
    /** The project's worktrees. */
    worktrees: readonly Worktree[];
    /** The picked worktree; null: the project's own folder. */
    worktree: Worktree | null;
    /** The branch the project's folder is on; null: not known, no repository, or several in it. */
    head?: string | null;
    /** How many repositories the project's folder holds where it is no one repository. */
    repositories?: number;
    /** How the project is drawn; without the user's pick, as it is made from its name and folder. */
    look?: ProjectLook;
    /** The worktrees are being read, or why they could not be. */
    worktreesState?: 'loading' | { message: string } | null;
    /** Why no worktree can be made of the project's folder; null: it can. */
    newWorktreeWhy?: string | null;
    disabled?: boolean;
    onworktree: (id: WorktreeId | null) => void;
    onnewworktree: () => void;
    onretryworktrees: () => void;
    /** The list opened: what it shows may be read. */
    onopen?: () => void;
  } = $props();

  const t = i18n.t;
  const NEW_WORKTREE = 'project.newWorktree';
  const FOLDER = 'project.folder';

  let open = $state(false);
  $effect(() => {
    if (open) untrack(() => onopen?.());
  });
  let shown = $derived(look ?? madeLook(project));
  /** Where the chat starts: its worktree's branch, else the folder's. */
  let place = $derived(worktree ? shortBranch(worktree.branch) : (head ?? t('home.start.folder')));
  let says = $derived(t('home.start.chip', { place }));
  const width = composerWidth();
  /** A narrow card's plate says where alone; its tooltip and its name say the whole. */
  let short = $derived(width() < NARROW.start);
  /** Rows in sight; the others scroll. */
  const ROWS = 9;
  /** How high the list stands; null: as high as its rows, while no more than `ROWS` are. */
  let listPx = $state<number | null>(null);

  /**
   * `{@attach endAtRow}` on the list: it ends at a row's foot, its rows of two lines whatever they
   * are. `ROWS` show, fewer where the window leaves the popover less room: no row is cut.
   */
  const endAtRow: Attachment<HTMLElement> = (list) => {
    const panel = list.closest<HTMLElement>('[data-overlay="popover"]');
    const fit = () => {
      const rows = [...list.querySelectorAll<HTMLElement>('[data-pick-row]')];
      // The popover comes in scaled: what is on screen, back to the list's own size.
      const box = list.getBoundingClientRect();
      const scale = box.height / parseFloat(getComputedStyle(list).height) || 1;
      const footOf = (row: HTMLElement) =>
        (row.getBoundingClientRect().bottom - box.top) / scale + list.scrollTop;
      let count = Math.min(rows.length, ROWS);
      // The room the window leaves the popover (its placement's), less what is not the list.
      const room = panel
        ? parseFloat(getComputedStyle(panel).getPropertyValue('--bits-popover-content-available-height'))
        : Number.NaN;
      if (panel && Number.isFinite(room)) {
        const others = panel.offsetHeight - list.offsetHeight;
        while (count > 1 && footOf(rows[count - 1] as HTMLElement) > room - others) count--;
      }
      const last = rows[count - 1];
      if (!last || count === rows.length) {
        listPx = null;
        return;
      }
      const foot = footOf(last);
      // Nothing is laid out (no window): the list keeps its rows.
      listPx = foot > 0 ? foot : null;
    };
    fit();
    // Rows come as the worktrees are read; the popover's room comes once it is placed, and changes
    // with the window.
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
  let cut = $state(false);
  let plate = $state<HTMLButtonElement | null>(null);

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

{#snippet square()}
  <ProjectMark
    glyph={shown.glyph}
    letters={shown.letters}
    color={shown.color}
    emoji={shown.emoji}
    size={16}
  />
{/snippet}

<!-- The check's place is kept on every row: the marks stand in one column. -->
{#snippet checked(on: boolean)}
  {#if on}<Check size={16} class="text-fg" />{:else}<span class="w-4 shrink-0" aria-hidden="true"></span>{/if}
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={cut || short ? says : ''}>
        {#snippet children({ props: tip })}
          <!-- It gives way before the model's and the mode's plates, which say what runs: in a narrow
               card it says where alone, then it is cut, down to its first characters. -->
          <Plate
            {...props}
            {...tip}
            bind:ref={plate}
            bind:cut
            chevron
            class="max-w-[240px] min-w-[68px] shrink-[4]"
            aria-label={says}
            data-chip="start"
            data-measure="start-plate"
          >
            {short ? place : says}
          </Plate>
        {/snippet}
      </Tip>
    {/snippet}
  </Popover.Trigger>
  <!-- Over the composer, as the model's and the mode's menus are, its left at the card's. -->
  <Popover.Content
    width={POP_WIDTH.md}
    over={() => pickerBox(plate)}
    side="top"
    align="start"
    label={t('home.start', { project: project.name })}
  >
    <PickList.Root label={t('home.start', { project: project.name })}>
      <PickList.List max={listPx} {@attach endAtRow}>
        <PickList.Group label={t('home.start', { project: project.name })}>
          <PickList.Item
            value={FOLDER}
            label={head ?? t('home.start.folder')}
            sub={head !== null
              ? t('home.start.folder')
              : repositories === 1
                ? t('home.start.repositoryOne')
                : repositories > 1
                  ? t('home.start.repositories', { count: repositories })
                  : undefined}
            icon={head === null ? undefined : Branch}
            leading={head === null ? square : undefined}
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
                    <CutText
                      {...props}
                      text={visibleText(t('home.start.worktree', { folder: folderOf(w.path) }))}
                    />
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
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
