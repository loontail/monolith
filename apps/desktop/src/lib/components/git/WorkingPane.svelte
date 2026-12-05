<script lang="ts">
  // The uncommitted changes of a checkout: what is in progress over them (OpBanner), conflicts, what
  // is not staged and what is as cards, and the commit at the foot. A conflict's row has its ways out
  // where it is pointed at: the merge tool, either side whole, and Mark resolved once its text has no
  // conflict markers left. The Changes panel and the Git tab's column are the
  // same pane. The cards share the room over the commit block, each down to its head and two rows,
  // and scroll on their own: a long list of changes never pushes what is staged away, and no card goes
  // under the commit block. Where even that leaves too little room, the block scrolls with them.
  import { tick } from 'svelte';
  import {
    Button,
    ContextMenu,
    EmptyState,
    ErrorState,
    LoadingState,
    PanelBody,
    scrollEdge,
    StickyFoot,
  } from '$lib/components/ui';
  import {
    ArrowLeft,
    ArrowRight,
    Check,
    GitMerge,
    Minus,
    Pencil,
    Plus,
    TriangleAlert,
  } from '$lib/components/ui/icons';
  import type { ChangeEntry } from '$lib/git/api';
  import { entryKey, liveSource, sameSource, sourceOf } from '$lib/git/changes';
  import { changedFile, closeDiff, diffShown, openAtChange, openDiff } from '$lib/git/open';
  import { PaneSelection } from '$lib/git/pane.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { openFile as openTab } from '$lib/workspace/open';
  import CommitBlock from './CommitBlock.svelte';
  import FileList, { FILE_ROW } from './FileList.svelte';
  import FileMenu from './FileMenu.svelte';
  import OpBanner from './OpBanner.svelte';
  import OpStatus from './OpStatus.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    where: 'panel' | 'tab';
  }

  let { projectId, repo, where }: Props = $props();
  const t = i18n.t;
  const picked = new PaneSelection();

  let lists = $state<HTMLElement>();
  let body = $state<HTMLElement | null>(null);
  /** The rows of a card that stay in sight over the commit block, or all of them where fewer. */
  const LEAST = 2;
  /**
   * Stage all, Unstage all: a ghost with words that fills its section's head row, 30 high, 2 px from
   * the section's top and end, a plate as its rows are, 6 round; its words 8 px in (the border's pixel
   * in that at rest), so they end on the panel's 16 px line.
   */
  const HEAD_GHOST = 'px-[7px] glass:px-2';
  /** Above the commit block a group's head and two rows (38 px) show whole, or it scrolls with them. */
  const ROOM = 132;
  let short = $state(false);
  let groups = $derived(repo.groups);
  $effect(() => {
    const pane = body;
    const foot = pane?.querySelector<HTMLElement>(':scope > [data-foot]');
    // The cards there are.
    void [groups, lists];
    if (!pane || !foot) return;
    // Not even one card's head and two rows over it, or the cards could not shrink enough (sticky or
    // not, the block takes the same room). A head over the pane takes its height off the room.
    const look = () => {
      whole(pane);
      const head = parseFloat(getComputedStyle(pane).getPropertyValue('--head-room')) || 0;
      short =
        pane.clientHeight < foot.offsetHeight + ROOM + head || pane.scrollHeight > pane.clientHeight + 1;
    };
    const sizes = new ResizeObserver(look);
    sizes.observe(pane);
    sizes.observe(foot);
    for (const card of lists?.children ?? []) sizes.observe(card);
    look();
    return () => sizes.disconnect();
  });
  /**
   * A card that scrolls on its own shows its rows whole: as high as the room gives it, down to a
   * whole row, the rest air under it rather than the top of the next row. All are measured as the
   * room gives them before any is cut, so one cut first leaves the others no more than theirs.
   */
  function whole(pane: HTMLElement): void {
    const capped = [...pane.querySelectorAll<HTMLElement>('[data-git-capped]')];
    for (const el of capped) el.style.maxHeight = '';
    const given = capped.map((el) => ({ el, height: el.clientHeight, all: el.scrollHeight }));
    for (const { el, height, all } of given)
      if (all > height) el.style.maxHeight = `${Math.floor(height / FILE_ROW) * FILE_ROW}px`;
  }
  let order = $derived([...groups.conflicts, ...groups.changes, ...groups.staged]);
  let empty = $derived(order.length === 0);
  let more = $derived(repo.detail?.truncated ? t('git.files.more') : undefined);

  /** The diff the centre shows, as the checkout is now (an untracked file may be tracked since). */
  let shownSource = $derived(
    repo.centre ? liveSource(repo.centre.source, repo.detail ? repo.files : null) : null,
  );

  const selected = (entry: ChangeEntry): boolean =>
    picked.has(entry) ||
    (where === 'tab'
      ? shownSource !== null && sameSource(sourceOf(entry), shownSource)
      : diffShown(projectId, repo, entry));

  /** The row's diff is what shows: in place of the graph, or in the tab on screen beside the chat. */
  const shows = (entry: ChangeEntry): boolean =>
    where === 'tab'
      ? shownSource !== null && sameSource(sourceOf(entry), shownSource)
      : diffShown(projectId, repo, entry);

  function open(entry: ChangeEntry, event: MouseEvent) {
    if (event.ctrlKey || event.metaKey) picked.toggle(entry);
    else if (event.shiftKey) picked.extend(entry, order);
    // The second click of a double click: the first one did its part, the double click opens the file.
    else if (event.detail > 1) return;
    else if (!entry.folder && shows(entry)) {
      // The file that shows, again: its diff goes (a tab the row opened closes, another stays with
      // what it showed before).
      picked.clear();
      if (where === 'tab') repo.centre = null;
      else closeDiff();
    } else {
      picked.only(entry);
      // In the panel the file's Diff opens in the centre beside the chat, which stays with its panel.
      if (!entry.folder) openDiff(projectId, repo, entry, where);
    }
  }

  function edit(entry: ChangeEntry) {
    const target = changedFile(projectId, repo.view, entry);
    if (target) void openAtChange(target, repo.id, sourceOf(entry));
  }

  /** The file in a tab of its own, in Edit. */
  const editor = (entry: ChangeEntry) => {
    const target = changedFile(projectId, repo.view, entry);
    return target
      ? {
          label: t('git.files.edit'),
          icon: Pencil,
          onclick: () => void openTab(target, null, { mode: 'edit', focus: 'editor' }),
        }
      : undefined;
  };

  /** The row's button: it acts on every selected file of the group. */
  function act(entry: ChangeEntry) {
    const paths = picked.with(entry, order).map((e) => e.path);
    if (entry.group === 'conflict') void repo.act({ op: 'markResolved', paths });
    else if (entry.group === 'staged') repo.unstage(paths);
    else repo.stage(paths);
  }

  const press = (e: ChangeEntry) => () => void moving(() => act(e));
  const stage = (e: ChangeEntry) => ({ label: t('git.files.stage'), icon: Plus, onclick: press(e) });
  const unstage = (e: ChangeEntry) => ({ label: t('git.files.unstage'), icon: Minus, onclick: press(e) });
  /** A conflict's ways out, on its row: the merge tool, either side whole, Mark resolved. */
  const ways = (e: ChangeEntry) => {
    const sides = repo.detail?.sides;
    const take = (how: 'current' | 'incoming') => () =>
      void repo.act({ op: 'resolveAll', how, paths: picked.with(e, order).map((f) => f.path) });
    return [
      { label: t('git.files.merge'), icon: GitMerge, onclick: () => openDiff(projectId, repo, e, where) },
      {
        label: t('git.files.takeCurrent', { name: sides?.current ?? '' }),
        icon: ArrowLeft,
        onclick: take('current'),
      },
      {
        label: t('git.files.takeIncoming', { name: sides?.incoming ?? '' }),
        icon: ArrowRight,
        onclick: take('incoming'),
      },
      // While its text has conflict markers, Mark resolved waits.
      ...(repo.detail?.marked.includes(e.path)
        ? []
        : [{ label: t('git.files.resolved'), icon: Check, onclick: press(e) }]),
    ];
  };

  // ---- The focus, where its row or its group went ----

  const rows = () => [...(lists?.querySelectorAll<HTMLElement>('[data-file-row]') ?? [])];
  const button = (row: HTMLElement | undefined) => row?.querySelector<HTMLElement>('button');
  /**
   * The buttons a focus that moves keeps to, by their place: the row's own and its action. Edit, which
   * only some rows have and only the pointed-at or focused one shows, is not counted.
   */
  const stops = (row: Element | undefined): HTMLElement[] => [
    ...(row?.querySelectorAll<HTMLElement>('button:not([data-row-extra])') ?? []),
  ];

  /**
   * Runs a move of rows. The focus on a row, or on its button, goes to the row that takes its place in
   * the pane, on the same button; it never falls out of the pane.
   */
  async function moving(run: () => void) {
    const on = document.activeElement;
    const row = on instanceof HTMLElement ? on.closest<HTMLElement>('[data-file-row]') : null;
    const at = row ? rows().indexOf(row) : -1;
    const which = row && on instanceof HTMLElement ? stops(row).indexOf(on) : -1;
    run();
    if (at < 0) return;
    await tick();
    if (on instanceof HTMLElement && on.isConnected && lists?.contains(on)) return;
    const left = rows();
    const next = left[Math.min(at, left.length - 1)];
    const buttons = stops(next);
    (buttons[which] ?? buttons[0])?.focus();
  }

  /**
   * The row the focus was on last while it was in the lists: its file's key, where it stood among the
   * drawn rows and on which of its buttons. When that file leaves the lists later (a discard after its
   * question, a stash or an ignore from the menu, a change on disk), the focus goes to the row that
   * takes its place, else to the message: it never falls to the page. A long list that only stops
   * drawing the row as it scrolls away moves nothing: the row takes the focus back once it is drawn
   * again (`away` meanwhile).
   */
  let held: { el: Element; key: string; at: number; which: number; away: boolean } | null = null;
  let keys = $derived(new Set(order.map(entryKey)));

  function onfocusout(event: FocusEvent) {
    const to = event.relatedTarget;
    const from = event.target;
    // A row's menu or question gives the focus back to it.
    if (to instanceof Element && !lists?.contains(to) && !to.closest('[data-overlay]')) held = null;
    else if (to === null && from instanceof Element)
      // The page or another window took it, while the row stays.
      requestAnimationFrame(() => {
        if (held?.el === from && from.isConnected) held = null;
      });
  }

  /** The focus on a drawn row's button, without scrolling the pane. */
  function focusRow(row: HTMLElement | undefined, which: number): boolean {
    const buttons = stops(row);
    const to = buttons[which] ?? buttons[0];
    to?.focus({ preventScroll: true });
    return to !== undefined;
  }

  $effect(() => {
    const el = body;
    if (!el) return;
    const observer = new MutationObserver(() => {
      if (held === null) return;
      if (held.el.isConnected) {
        // A long list draws other rows above it as it scrolls.
        const row = held.el.closest<HTMLElement>('[data-file-row]');
        if (row) held.at = rows().indexOf(row);
        return;
      }
      const now = document.activeElement;
      if (now !== null && now !== document.body && now.isConnected) {
        // Somewhere else took the focus meanwhile; the row's own menu or question keeps it.
        if (!now.closest('[data-overlay]')) held = null;
        return;
      }
      const key = held.key;
      if (keys.has(key)) {
        held.away = true;
        focusRow(
          rows().find((row) => row.dataset.fileRow === key),
          held.which,
        );
        return;
      }
      // It left while it was not drawn: nothing in the pane stands in its place.
      if (held.away) {
        held = null;
        return;
      }
      const left = rows();
      if (!focusRow(left[Math.min(held.at, left.length - 1)], held.which))
        el.querySelector<HTMLElement>('textarea[data-git-message]')?.focus({ preventScroll: true });
    });
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  });

  /** Stage all, Unstage all: when their group goes, the focus goes to the other one. */
  async function moveAll(run: () => void, other: string) {
    const on = document.activeElement;
    run();
    await tick();
    if (!(on instanceof HTMLElement) || on.isConnected) return;
    const group = lists?.querySelector(`[data-git-files="${CSS.escape(other)}"]`);
    (group?.querySelector<HTMLElement>('[data-git-head]') ?? button(rows()[0]))?.focus();
  }

  // ---- The keys ----

  const entryOf = (row: Element | null | undefined) => {
    const key = row instanceof HTMLElement ? row.dataset.fileRow : undefined;
    return key === undefined ? undefined : order.find((e) => entryKey(e) === key);
  };

  async function onkeydown(event: KeyboardEvent) {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-file-row]') : null;
    const entry = entryOf(row);
    if (!row || !entry) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const all = rows();
    const at = all.indexOf(row);
    const go = (to: number) => {
      const next = all[Math.max(0, Math.min(all.length - 1, to))];
      const found = entryOf(next);
      if (!next || !found) return;
      if (event.shiftKey) picked.extend(found, order);
      else picked.only(found);
      button(next)?.focus();
    };
    if (event.key === 'ArrowDown' && !ctrl) go(at + 1);
    else if (event.key === 'ArrowUp' && !ctrl) go(at - 1);
    else if (event.key === 'Home' && !ctrl) go(0);
    else if (event.key === 'End' && !ctrl) go(all.length - 1);
    else if (event.key === ' ' && !ctrl) {
      event.preventDefault();
      // The row went to another list: the focus stays in its place.
      await moving(() => act(entry));
      return;
    } else if (event.key === 'Delete' && entry.group !== 'conflict') {
      const files = picked.with(entry, order);
      void repo.act({
        op: 'discard',
        files: files.map(({ path, from, group, untracked }) => ({ path, from, group, untracked })),
      });
    } else if (ctrl && event.code === 'KeyA') picked.all(order);
    else return;
    event.preventDefault();
  }

  /** Tab comes back to the row that had the focus last. */
  function onfocusin(event: FocusEvent) {
    const on = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-file-row]') : null;
    if (!on) return;
    const all = rows();
    for (const row of all) for (const b of row.querySelectorAll('button')) b.tabIndex = row === on ? 0 : -1;
    const which = stops(on).indexOf(event.target as HTMLElement);
    const key = on.dataset.fileRow ?? '';
    held = { el: event.target as Element, key, at: all.indexOf(on), which: Math.max(0, which), away: false };
  }

  // ---- The menu ----

  let menu = $state.raw<ChangeEntry | null>(null);
  function oncontextmenucapture(event: MouseEvent) {
    const row = event.target instanceof Element ? event.target.closest('[data-file-row]') : null;
    const entry = entryOf(row);
    menu = entry ?? null;
    if (!entry) {
      // Beside the rows there is nothing to ask for.
      event.preventDefault();
      event.stopPropagation();
    } else if (!picked.has(entry)) picked.only(entry);
  }
</script>

<!-- How many files a group has, beside its name; "40+" where not all are listed. -->
{#snippet count(n: number, cut: boolean)}
  <span class="tabular-nums" data-git-files-count>{cut ? t('git.files.countMore', { n }) : n}</span>
{/snippet}

<!-- Its lists are sections, a line between two; what says how it stands and the commit block stand
     loose, on its 16 px line. -->
<PanelBody
  bind:ref={body}
  sections
  data-git-scroll
  data-git-pane={where}
  data-measure="git-pane"
  {@attach scrollEdge}
>
  {#if where === 'panel'}<OpStatus {projectId} {repo} look="notice" class="mx-2.5" />{/if}
  <OpBanner {repo} class="mx-2.5" />
  {#if repo.detail === null && repo.error}
    <ErrorState
      scale="row"
      text={repo.error.message}
      actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
      class="mx-2.5"
    />
  {:else if repo.detail === null}
    <LoadingState scale="row" class="mx-2.5" />
  {:else if empty}
    <EmptyState scale="row" text={t('git.files.none')} class="mx-2.5" />
  {:else}
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        {#snippet child({ props })}
          <!-- No box of its own: the cards are the pane's, to share its room. -->
          <div
            {...props}
            bind:this={lists}
            class="contents"
            {oncontextmenucapture}
            {onkeydown}
            {onfocusin}
            {onfocusout}
          >
            {#if groups.conflicts.length > 0}
              <FileList
                label={t('git.files.conflicts')}
                entries={groups.conflicts}
                {selected}
                edit={ways}
                onopen={open}
                ondblclick={edit}
                multiple
                first
                fill={LEAST}
              >
                {#snippet beside()}
                  <span class="flex items-center gap-1 text-label text-error" data-git-conflict-mark>
                    <TriangleAlert size={14} />{groups.conflicts.length}
                  </span>
                {/snippet}
              </FileList>
            {/if}
            {#if groups.changes.length > 0}
              <!-- Scripts and tests know it by its old name, Changes. -->
              <FileList
                label={t('git.files.notStaged')}
                group={t('git.files.changes')}
                entries={groups.changes}
                {selected}
                action={stage}
                edit={editor}
                onopen={open}
                ondblclick={edit}
                multiple
                {more}
                first={groups.conflicts.length === 0}
                fill={LEAST}
              >
                {#snippet beside()}{@render count(groups.changes.length, more !== undefined)}{/snippet}
                {#snippet head()}
                  <Button
                    variant="ghost"
                    size="strip"
                    corner="sm"
                    class={HEAD_GHOST}
                    onclick={() => void moveAll(() => repo.stageAll(), t('git.files.staged'))}
                    data-git-head
                  >
                    {t('git.files.stageAll')}
                  </Button>
                {/snippet}
              </FileList>
            {/if}
            {#if groups.staged.length > 0}
              <FileList
                label={t('git.files.staged')}
                entries={groups.staged}
                {selected}
                action={unstage}
                edit={editor}
                onopen={open}
                ondblclick={edit}
                multiple
                more={groups.changes.length === 0 ? more : undefined}
                first={groups.conflicts.length === 0 && groups.changes.length === 0}
                fill={LEAST}
              >
                {#snippet beside()}
                  {@render count(groups.staged.length, more !== undefined && groups.changes.length === 0)}
                {/snippet}
                {#snippet head()}
                  <Button
                    variant="ghost"
                    size="strip"
                    corner="sm"
                    class={HEAD_GHOST}
                    onclick={() => void moveAll(() => repo.unstageAll(), t('git.files.changes'))}
                    data-git-head
                  >
                    {t('git.files.unstageAll')}
                  </Button>
                {/snippet}
              </FileList>
            {/if}
          </div>
        {/snippet}
      </ContextMenu.Trigger>
      <ContextMenu.Content label={menu?.path}>
        {#if menu}<FileMenu {projectId} {repo} {where} entry={menu} entries={picked.with(menu, order)} />{/if}
      </ContextMenu.Content>
    </ContextMenu.Root>
  {/if}
  <StickyFoot class={short ? 'static mx-2.5' : 'mx-2.5'}>
    <CommitBlock {projectId} {repo} />
  </StickyFoot>
</PanelBody>
