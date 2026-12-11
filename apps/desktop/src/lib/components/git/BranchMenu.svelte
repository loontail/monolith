<script lang="ts">
  // Finding a branch to switch to, or making one. `pick` only chooses:
  // "Cherry-pick onto". The list draws its first rows, and more as its end comes into sight. A branch
  // is drawn as its pill is: HEAD's with a check, a computer for one here, a cloud where its remote's
  // stands at the same commit, how many commits there are to push and to pull; the remotes' group
  // has only what is not here too, by its name without the remote's (another remote than the one
  // after it). To switch, while nothing is typed, the branches checked out last come first (Recent:
  // HEAD's, then as HEAD's reflog says), the + beside the field makes a branch, a worktree, a tag or
  // a remote (`RefsCreate`), and every branch has its menu (`RefMenu`) at its › , by a right click,
  // → at the end of what is typed or the menu key; a pick in it closes the list.
  import type { Attachment } from 'svelte/attachments';
  import { ContextMenu, PickControl, PickList, Popover } from '@monolith/design-system';
  import { Branch, Check, ChevronRight, Cloud, FolderGit2, Laptop } from '@monolith/design-system/icons';
  import type { LocalRef } from '$lib/git/api';
  import { dashed, validName } from '$lib/git/names';
  import { refGroups, type RefRow } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import RefMenu from './RefMenu.svelte';
  import RefsCreate from './RefsCreate.svelte';
  import SyncCount from './SyncCount.svelte';

  interface Props {
    repo: RepoState;
    mode: 'switch' | 'pick';
    open?: boolean;
    title?: string;
    anchor?: HTMLElement | null;
    /** A press on it is no press outside: its own click closes the list. */
    keep?: HTMLElement | null;
    offset?: number;
    alignOffset?: number;
    /** To switch: the project, whose branches have their menus and the + beside the field. */
    projectId?: string;
    /** A local branch. */
    onpick: (branch: LocalRef) => void;
    /** A remote branch, by its remote and its name. */
    onremote?: (remote: string, name: string) => void;
    oncreate?: (name: string) => void;
  }

  let {
    repo,
    mode,
    open = $bindable(false),
    title,
    anchor = null,
    keep,
    offset = 6,
    alignOffset = 0,
    projectId,
    onpick,
    onremote,
    oncreate,
  }: Props = $props();
  const t = i18n.t;
  /** Rows drawn at first, and how many more each time the end of the list comes near. */
  const STEP = 40;
  /** How near, px. */
  const NEAR = 160;
  /** The branches checked out last that come first. */
  const RECENT = 5;

  let typed = $state('');
  $effect(() => {
    if (!open) return;
    typed = '';
    void repo.needRefs();
  });

  let text = $derived(typed.trim().toLocaleLowerCase());
  const has = (name: string) => name.toLocaleLowerCase().includes(text);
  /** To switch, with nothing typed: HEAD's branch, then those its reflog says were checked out last. */
  let recent = $derived.by((): LocalRef[] => {
    const refs = repo.refs;
    if (mode !== 'switch' || text !== '' || !refs) return [];
    const head = refs.locals.find((b) => b.current);
    const names = new Set([...(head ? [head.name] : []), ...refs.recent]);
    return [...names]
      .map((name) => refs.locals.find((b) => b.name === name))
      .filter((b) => b !== undefined)
      .slice(0, RECENT);
  });
  let allLocals = $derived(
    (repo.refs?.locals ?? []).filter((b) => has(b.name) && !recent.some((r) => r.name === b.name)),
  );
  let here = $derived(new Set((repo.refs?.locals ?? []).map((b) => b.name)));
  let several = $derived((repo.refs?.remotes.length ?? 0) > 1);
  let allRemotes = $derived(
    mode === 'pick'
      ? []
      : (repo.refs?.remotes ?? [])
          .flatMap((group) =>
            group.branches.map((b) => ({
              remote: group.name,
              name: b.name,
              full: `${group.name}/${b.name}`,
            })),
          )
          .filter((b) => !here.has(b.name) && has(b.full)),
  );
  /** A local branch at the same commit as the remote branch it follows: one pill, a computer and a cloud. */
  const even = (b: LocalRef) => b.upstream !== null && !b.gone && b.ahead === 0 && b.behind === 0;
  /** How many rows are drawn, for what is typed now: the local ones first. */
  let asked = $state.raw({ text: '', count: STEP });
  let count = $derived(asked.text === text ? asked.count : STEP);
  let locals = $derived(allLocals.slice(0, count));
  let remotes = $derived(allRemotes.slice(0, Math.max(0, count - allLocals.length)));
  let cut = $derived(count < allLocals.length + allRemotes.length);
  /**
   * After the drawn rows: asks for more once they are near the foot of the list, and again after each
   * step while they still are (`drawn` gives a new one).
   */
  const nearEnd =
    (drawn: number): Attachment<HTMLElement> =>
    (el) => {
      if (typeof IntersectionObserver === 'undefined') return;
      const seen = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) asked = { text, count: drawn + STEP };
        },
        { root: el.parentElement, rootMargin: `0px 0px ${NEAR}px 0px` },
      );
      seen.observe(el);
      return () => seen.disconnect();
    };
  let name = $derived(typed.trim());
  let fresh = $derived(
    mode === 'switch' &&
      oncreate !== undefined &&
      validName(name) &&
      !(repo.refs?.locals ?? []).some((b) => b.name === name),
  );

  /**
   * Nine rows under the words of their groups, or eight and the row that makes one: the list ends at a
   * row's foot and keeps about its height while a name is typed. Recent's last row and the words of
   * the group after it have no gap between them.
   */
  const ROW_GAP = PickList.listPx({ rows: 2 }) - 2 * PickList.listPx({ rows: 1 });
  let listPx = $derived(
    recent.length > 0
      ? PickList.listPx({ rows: 9, labels: 2 }) - ROW_GAP
      : PickList.listPx(fresh ? { rows: 8, labels: 1, adds: 1 } : { rows: 9, labels: 1 }),
  );

  function done(run: () => void) {
    // Before it closes: closing ends what opened it, and the props it gave.
    run();
    open = false;
  }

  /** While it is typed, a space of a new branch's name is a dash. */
  function onbeforeinput(event: InputEvent & { currentTarget: HTMLInputElement }) {
    if (mode !== 'switch' || event.data === null || !/\s/u.test(event.data)) return;
    event.preventDefault();
    event.currentTarget.setRangeText(
      dashed(event.data),
      event.currentTarget.selectionStart ?? typed.length,
      event.currentTarget.selectionEnd ?? typed.length,
      'end',
    );
    typed = event.currentTarget.value;
  }

  // ---- A branch's menu ----

  /** Its branches have their menus: to switch, in a project. */
  let menus = $derived(mode === 'switch' && projectId !== undefined);
  const control = new PickControl({ highlight: 'first' });
  /** The branches as the refs have them, by their rows' values (`local main`, `remote origin/x`). */
  let rows = $derived.by(() => {
    const none = { list: null, loading: false, connected: false };
    const all = repo.refs ? refGroups(repo.refs, none, '').flatMap((g) => g.rows) : [];
    return new Map(all.filter((r) => r.kind === 'local' || r.kind === 'remote').map((r) => [r.key, r]));
  });
  let menu = $state.raw<RefRow | null>(null);
  let menuOpen = $state(false);
  /** A pick in the branch's menu: the list closes with it. */
  let chosen = false;

  /** The branch's menu at its row, beside its end, as a submenu stands. */
  function menuAt(row: HTMLElement) {
    const box = row.getBoundingClientRect();
    row.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.right + 2,
        clientY: box.top - 6,
      }),
    );
  }

  function oncontextmenucapture(event: MouseEvent) {
    const value =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-pick-row]')?.dataset.value
        : undefined;
    const row = value === undefined ? undefined : rows.get(value);
    if (!menus || !row) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    chosen = false;
    menu = row;
  }

  /** → at the end of what is typed, or the menu key: the menu of the branch the keys are at. */
  function onkeydown(event: KeyboardEvent) {
    if (!menus) return;
    const field = event.target instanceof HTMLInputElement ? event.target : null;
    const atEnd =
      field !== null &&
      field.selectionStart === field.value.length &&
      field.selectionEnd === field.value.length;
    const asks =
      event.key === 'ContextMenu' ||
      (event.key === 'F10' && event.shiftKey) ||
      (event.key === 'ArrowRight' &&
        atEnd &&
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey);
    const id = control.activeId;
    const row = id ? document.getElementById(id) : null;
    if (!asks || !row || !rows.has(control.active ?? '')) return;
    event.preventDefault();
    event.stopPropagation();
    menuAt(row);
  }

  /**
   * A row of the branch's menu was picked by a click or a key: its own rows, or a submenu's (Reset's
   * modes), whose panel stands apart in the document, outside the menu's.
   */
  function picked(event: Event) {
    if (!menuOpen) return;
    const item = event.target instanceof Element ? event.target.closest('[role^="menuitem"]') : null;
    if (!item || item.hasAttribute('aria-haspopup') || item.getAttribute('aria-disabled') === 'true') return;
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
    chosen = true;
  }
</script>

<svelte:document onclickcapture={picked} onkeydowncapture={picked} />

<Popover.Root bind:open>
  <Popover.Content
    width={POP_WIDTH.lg}
    {anchor}
    {keep}
    {offset}
    {alignOffset}
    label={title ?? t('git.branch')}
    data-git-branches
  >
    {#if title}<Popover.Head {title} />{/if}
    <ContextMenu.Root
      bind:open={
        () => menuOpen,
        (on) => {
          menuOpen = on;
          if (!on && chosen) open = false;
        }
      }
    >
      <ContextMenu.Trigger disabled={!menus}>
        {#snippet child({ props })}
          <div {...props} class="contents" {oncontextmenucapture}>
            <PickList.Root bind:value={typed} label={title ?? t('git.branch')} {control} {onkeydown}>
              {#if menus && projectId}
                <!-- The field and, as high and round, the + of what can be made. -->
                <div class="mb-1.5 flex shrink-0 items-center gap-1.5">
                  <PickList.Field
                    placeholder={t('git.pick.field')}
                    maxlength={255}
                    class="mb-0 min-w-0 flex-1"
                    {onbeforeinput}
                  />
                  <RefsCreate {projectId} {repo} />
                </div>
              {:else}
                <PickList.Field
                  placeholder={mode === 'switch' ? t('git.pick.field') : t('git.pick.fieldOnly')}
                  maxlength={255}
                  {onbeforeinput}
                />
              {/if}
              <PickList.List max={listPx}>
                {#if repo.refs === null && repo.refsError}
                  <PickList.Failed text={repo.refsError.message} onretry={() => void repo.needRefs()} />
                {:else if repo.refs === null}
                  <PickList.Loading />
                {/if}
                {#if recent.length > 0}
                  <PickList.Group label={t('git.pick.recent')}>
                    {#each recent as b (b.name)}
                      {@render local(b)}
                    {/each}
                  </PickList.Group>
                {/if}
                {#if locals.length > 0}
                  <PickList.Group label={t('git.local')}>
                    {#each locals as b (b.name)}
                      {@render local(b)}
                    {/each}
                  </PickList.Group>
                {/if}
                {#if remotes.length > 0}
                  <PickList.Group label={t('git.remote')}>
                    {#each remotes as b (b.full)}
                      <PickList.Item
                        value="remote {b.full}"
                        label={b.name}
                        detail={several ? b.remote : undefined}
                        icon={Cloud}
                        right={menus ? more : undefined}
                        onselect={() => done(() => onremote?.(b.remote, b.name))}
                      />
                    {/each}
                  </PickList.Group>
                {/if}
                {#if cut}
                  <div class="h-px" aria-hidden="true" data-git-branches-more {@attach nearEnd(count)}></div>
                {/if}
                <PickList.Empty />
                {#snippet adds()}
                  {#if fresh}
                    <PickList.Add
                      label={t('git.pick.create', { name })}
                      onselect={() => done(() => oncreate?.(name))}
                    />
                  {/if}
                {/snippet}
              </PickList.List>
            </PickList.Root>
          </div>
        {/snippet}
      </ContextMenu.Trigger>
      <ContextMenu.Content label={menu?.label} long>
        {#if menu && projectId}
          <RefMenu {projectId} {repo} row={menu} keyed={false} />
        {/if}
      </ContextMenu.Content>
    </ContextMenu.Root>
  </Popover.Content>
</Popover.Root>

{#snippet local(b: LocalRef)}
  <PickList.Item
    value="local {b.name}"
    label={b.name}
    icon={b.current ? Check : Branch}
    onselect={() => done(() => onpick(b))}
  >
    {#snippet right()}
      <Laptop size={14} />
      {#if b.worktree}<FolderGit2 size={14} />{/if}
      {#if even(b)}<Cloud size={14} />{/if}
      {#if b.ahead}<SyncCount way="push" n={b.ahead} />{/if}
      {#if b.behind}<SyncCount way="pull" n={b.behind} />{/if}
      {#if menus}{@render more()}{/if}
    {/snippet}
  </PickList.Item>
{/snippet}

<!-- A branch's ›: its menu beside it. The keys reach it by → and the menu key. To the pointer it is a
     control (`data-press`: the arrow, and a veil as it is pressed), to a screen reader none. -->
{#snippet more()}
  <span
    class="-mr-1 grid size-5 shrink-0 place-items-center rounded-xs text-faint over:bg-hover over:text-fg down:veil-pressed"
    aria-hidden="true"
    data-press
    onclick={(event) => {
      event.stopPropagation();
      const row = event.currentTarget.closest<HTMLElement>('[data-pick-row]');
      if (row) menuAt(row);
    }}
    data-git-branch-more
  >
    <ChevronRight size={14} />
  </span>
{/snippet}
