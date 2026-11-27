<script lang="ts">
  // "Git: <project>" (docs/design/redesign/git.md 2.5, 2.8): the toolbar, the refs, the graph and the commit
  // column of one checkout, or why there is none. It opens at once, whatever is known, and never hides
  // itself.
  import { tick, untrack } from 'svelte';
  import { git } from '$lib/git';
  import { undoable } from '$lib/git/tools';
  import { gitUi } from '$lib/git/ui.svelte';
  import type { TabViewProps } from '../shell/registry';
  import BranchMenu from './BranchMenu.svelte';
  import CentreFile from './CentreFile.svelte';
  import CommitColumn from './CommitColumn.svelte';
  import GitState from './GitState.svelte';
  import GitToolbar from './GitToolbar.svelte';
  import GraphView from './GraphView.svelte';
  import NewBranchPopover from './NewBranchPopover.svelte';
  import OpStrip from './OpStrip.svelte';
  import RefsColumn from './RefsColumn.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let projectId = $derived(tab.projectId ?? '');
  // A tab that opens shows the graph with the uncommitted changes selected (2.5), unless the click that
  // opened it asked for a commit or a file of it.
  untrack(() => {
    const opened = git.shown(tab.projectId ?? '', 'tab');
    if (opened && gitUi.aimed !== opened.id) {
      opened.select({ kind: 'work' });
      opened.centre = null;
    }
    gitUi.aimed = null;
  });
  $effect(() => {
    if (visible && projectId) return git.attach(projectId);
  });

  let view = $derived(git.view(projectId, 'tab'));
  let repo = $derived(git.shown(projectId, 'tab'));
  let several = $derived(git.repositories(projectId).length > 1);
  $effect(() => {
    if (visible && repo) return repo.look('tab');
  });

  let root = $state<HTMLElement>();
  let graph = $state<ReturnType<typeof GraphView>>();
  let request = $derived(gitUi.newBranch && gitUi.newBranch.repo === repo ? gitUi.newBranch : null);
  let onto = $derived(gitUi.onto && gitUi.onto.repo === repo ? gitUi.onto : null);

  const inField = (event: KeyboardEvent) =>
    event.target instanceof Element &&
    event.target.closest('input, textarea, [contenteditable="true"]') !== null;

  /** The three columns, for F6. */
  function columns(): HTMLElement[] {
    const of = (selector: string) => root?.querySelector<HTMLElement>(selector) ?? null;
    const first = (el: HTMLElement | null) =>
      el?.querySelector<HTMLElement>('[tabindex="0"], button:not(:disabled), textarea') ?? null;
    const refs = of('[data-git-refs]');
    return [
      refs && refs.offsetParent !== null ? refs.querySelector<HTMLElement>('[role="listbox"]') : null,
      of('[data-git-rows]') ?? first(of('[data-git-file]')),
      first(of('[data-git-column]')),
    ].filter((el): el is HTMLElement => el !== null);
  }

  function cycle(step: 1 | -1) {
    const all = columns();
    const here = all.findIndex((el) => {
      const part = el.closest('[data-git-refs], [data-git-graph], [data-git-file], [data-git-column]');
      return part?.contains(document.activeElement) ?? false;
    });
    all[here < 0 ? 0 : (here + step + all.length) % all.length]?.focus();
  }

  async function find() {
    if (!repo) return;
    repo.centre = null;
    await tick();
    graph?.find();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || !repo) return;
    const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === 'F6' && plain) cycle(event.shiftKey ? -1 : 1);
    else if (event.key === 'F5' && plain) {
      void repo.refresh(true);
      void git.rescan(projectId);
    } else if (ctrl && !event.shiftKey && event.code === 'KeyF') void find();
    else if (inField(event)) return;
    else if (event.key === 'Escape') {
      if (!repo.back()) return;
      void tick().then(() => root?.querySelector<HTMLElement>('[data-git-rows]')?.focus());
    } else if (ctrl && event.code === 'KeyZ') {
      if (event.shiftKey) redo();
      else undo();
    } else if (ctrl && !event.shiftKey && event.code === 'KeyY') redo();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // The keys do what the tools would; a tool that is off does nothing.
  function undo() {
    if (repo && undoable(repo.detail, 'undo') && !repo.busy('index')) void repo.undo();
  }
  function redo() {
    if (repo && undoable(repo.detail, 'redo') && !repo.busy('index')) void repo.redo();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of everything inside) -->
<div
  bind:this={root}
  class="flex h-full min-h-0 flex-col surface-ground"
  data-git-tab={projectId}
  data-own-esc
  {onkeydown}
>
  {#if repo}
    <GitToolbar {projectId} {repo} />
    <OpStrip {projectId} {repo} look="strip" />
    <div class="flex min-h-0 flex-1 @max-[560px]/content:flex-col">
      <RefsColumn {projectId} {repo} />
      {#if repo.centre}
        <CentreFile {projectId} {repo} centre={repo.centre} {visible} onclose={() => repo?.back()} />
      {:else}
        <GraphView bind:this={graph} {projectId} {repo} {visible} />
      {/if}
      <CommitColumn {projectId} {repo} />
    </div>
    {#if request}
      {@const asked = request}
      <NewBranchPopover
        repo={asked.repo}
        start={asked.start}
        from={asked.from}
        anchor={asked.anchor}
        align={asked.align}
        offset={asked.align === 'center' ? 10 : 4}
        bind:open={
          () => visible,
          (on) => {
            if (!on) gitUi.newBranch = null;
          }
        }
      />
    {/if}
    {#if onto}
      {@const asked = onto}
      <BranchMenu
        repo={asked.repo}
        mode="pick"
        title={t('git.pick.onto')}
        anchor={asked.anchor}
        bind:open={
          () => visible,
          (on) => {
            if (!on) gitUi.onto = null;
          }
        }
        onpick={(branch) =>
          void asked.repo.act({ op: 'cherryPick', commit: asked.commit, onto: branch.name })}
      />
    {/if}
  {:else}
    {#if several}<GitToolbar {projectId} repo={null} />{:else}<div class="h-px shrink-0 bg-line"></div>{/if}
    <GitState {projectId} where="tab" view={view?.problem ? view : null} />
  {/if}
</div>
