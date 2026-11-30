<script lang="ts">
  // The Git tab's toolbar: Repository and Branch over the refs, the
  // tools centred over the graph, Find last (Filtered, with how many kinds of condition, while it
  // filters), nothing over the commit column; as wide as the tab gives them.
  import { Divider, fullText, Pressable } from '$lib/components/ui';
  import {
    ArrowDownToLine,
    ArrowUpFromLine,
    Branch,
    ChevronDown,
    ListFilter,
    Pop,
    Redo2,
    RotateCw,
    Search,
    Stash,
    Undo2,
  } from '$lib/components/ui/icons';
  import { git, gitOps } from '$lib/git';
  import type { LocalRef } from '$lib/git/api';
  import { openWorktree } from '$lib/git/open';
  import type { OpClass, RunningOp } from '$lib/git/ops.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { toolsOf, type Tool } from '$lib/git/tools';
  import { kindsOf } from '$lib/git/find';
  import { summaryOf } from './find/words';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import BranchMenu from './BranchMenu.svelte';
  import RepoMenu from './RepoMenu.svelte';
  import ToolButton from './ToolButton.svelte';

  /** Without `repo` (the repository cannot be read) another one can be chosen. */
  let { projectId, repo }: { projectId: string; repo: RepoState | null } = $props();
  const t = i18n.t;

  let view = $derived(git.view(projectId, 'tab'));
  let several = $derived(git.repositories(projectId).length > 1);
  let worktree = $derived(view?.kind === 'worktree');
  let name = $derived(view ? git.nameOf(projectId, view) : '');

  let branchButton = $state<HTMLButtonElement | null>(null);

  let tools = $derived(
    repo ? toolsOf({ name, detail: repo.detail, refs: repo.refs, pull: gitUi.pull }) : null,
  );
  let remotes = $derived((repo?.detail?.remotes.length ?? 0) > 0);
  let shown = $derived<readonly (Tool | '|')[]>(
    remotes
      ? ['undo', 'redo', '|', 'fetch', 'pull', 'push', '|', 'branch', 'stash', 'pop']
      : ['undo', 'redo', '|', 'publish', '|', 'branch', 'stash', 'pop'],
  );

  const ICONS = {
    undo: Undo2,
    redo: Redo2,
    fetch: RotateCw,
    pull: ArrowDownToLine,
    push: ArrowUpFromLine,
    publish: ArrowUpFromLine,
    branch: Branch,
    stash: Stash,
    pop: Pop,
  } as const;
  const LABELS = {
    undo: 'git.tool.undo',
    redo: 'git.tool.redo',
    fetch: 'git.tool.fetch',
    pull: 'git.tool.pull',
    push: 'git.tool.push',
    publish: 'git.tool.publish',
    branch: 'git.tool.branch',
    stash: 'git.tool.stash',
    pop: 'git.tool.pop',
  } as const;
  const HOLDS: Readonly<Record<Tool, OpClass>> = {
    undo: 'index',
    redo: 'index',
    fetch: 'net',
    pull: 'both',
    push: 'net',
    publish: 'net',
    branch: 'index',
    stash: 'index',
    pop: 'index',
  };
  const KEYS: Partial<Record<Tool, readonly string[]>> = {
    undo: ['Ctrl', 'Z'],
    redo: ['Ctrl', 'Shift', 'Z'],
  };

  function running(tool: Tool): RunningOp | null {
    if (!repo) return null;
    switch (tool) {
      case 'undo':
      case 'redo':
      case 'fetch':
      case 'pull':
        return repo.runs(tool);
      // Publish is a dialog first: Create and add runs from it.
      case 'publish':
        return repo.runs('remoteCreate');
      case 'push':
        return repo.runs('push', 'forcePush');
      case 'branch':
        return repo.runs('branchCreate');
      case 'stash':
        return repo.runs('stashPush');
      case 'pop':
        return repo.runs('stashPop');
    }
  }

  function press(tool: Tool, anchor: HTMLElement) {
    if (!repo) return;
    if (tool === 'branch')
      gitUi.toggleNewBranch({ repo, start: null, from: repo.head?.label ?? '', anchor, align: 'center' });
    else if (tool === 'undo') void repo.undo();
    else if (tool === 'redo') void repo.redo();
    else if (tool === 'fetch') repo.fetch();
    else if (tool === 'pull') repo.pull();
    else if (tool === 'push') repo.push();
    else if (tool === 'publish') repo.publish();
    else if (tool === 'stash') repo.stash();
    else void repo.pop();
  }

  /** Kinds of condition Find filters by, the branches' focus and a look into the changes among them. */
  let filtered = $derived(
    repo ? kindsOf(repo.find.conditions) + (repo.focus ? 1 : 0) + (repo.find.search ? 1 : 0) : 0,
  );

  function toggleFind() {
    if (!repo) return;
    if (repo.find.shown === 'open') repo.find.fold();
    else {
      repo.centre = null;
      repo.find.open();
    }
  }

  function cancelOf(run: RunningOp | null): (() => void) | undefined {
    if (!run || run.id === null || !run.cancellable || run.cancelled) return undefined;
    return () => void gitOps.cancel(run);
  }

  function pickBranch(branch: LocalRef) {
    if (!repo || branch.current) return;
    const elsewhere = repo.refs?.worktrees.find((w) => w.branch === branch.name && !w.shown);
    if (branch.worktree !== null && elsewhere) openWorktree(projectId, elsewhere);
    else repo.switchTo({ kind: 'local', name: branch.name });
  }

  // One Tab stop: the arrows go from tool to tool.
  let bar = $state<HTMLElement>();
  function onkeydown(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const all = [...(bar?.querySelectorAll<HTMLElement>('button') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? all.length - 1
          : (at + (event.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
    all[to]?.focus();
  }
  function onfocusin(event: FocusEvent) {
    for (const el of bar?.querySelectorAll<HTMLElement>('button') ?? [])
      el.tabIndex = el === event.target ? 0 : -1;
  }
  // What has just come is no Tab stop of its own.
  $effect(() => {
    void shown;
    void tools;
    const all = [...(bar?.querySelectorAll<HTMLElement>('button') ?? [])];
    const on =
      all.find((el) => el === document.activeElement) ?? all.find((el) => el.tabIndex === 0) ?? all[0];
    for (const el of all) el.tabIndex = el === on ? 0 : -1;
  });
</script>

{#snippet selector(label: string, value: string, props: Record<string, unknown>)}
  <Pressable
    {...props}
    class="selector grid min-w-0 gap-px rounded-sm px-[9px] py-[5px] text-left over:bg-hover"
    aria-label="{label}: {value}"
    data-git-repository
  >
    {@render words(label, value)}
  </Pressable>
{/snippet}

{#snippet words(label: string, value: string)}
  <span class="caption truncate text-caption text-faint">{label}</span>
  <span class="flex min-w-0 items-center gap-1.5 font-semibold">
    <span class="min-w-0 truncate" use:fullText>{value}</span>
    <ChevronDown size={12} class="shrink-0" />
  </span>
{/snippet}

<div
  class="flex h-14 shrink-0 items-center border-y border-line surface-side"
  data-measure="git-toolbar"
  data-git-toolbar
>
  <div
    class="flex w-(--git-refs,228px) min-w-0 shrink-0 gap-0.5 px-1 @max-[860px]/content:w-auto @max-[860px]/content:max-w-[40%]"
  >
    {#if several || worktree}
      <RepoMenu {projectId} where="tab" offset={10} alignOffset={6}>
        {#snippet trigger({ props })}
          {@render selector(worktree ? t('git.worktree') : t('git.repository'), name, props)}
        {/snippet}
      </RepoMenu>
    {/if}
    {#if repo}
      <Pressable
        bind:ref={branchButton}
        class="selector grid min-w-0 gap-px rounded-sm px-[9px] py-[5px] text-left over:bg-hover"
        aria-label="{t('git.branch')}: {repo.head?.label ?? ''}"
        aria-haspopup="dialog"
        aria-expanded={gitUi.branches === repo.id}
        onclick={() => (gitUi.branches = gitUi.branches === repo.id ? null : repo.id)}
        data-git-branch
      >
        {@render words(t('git.branch'), repo.head?.label ?? '')}
      </Pressable>
      <BranchMenu
        {repo}
        mode="switch"
        bind:open={() => gitUi.branches === repo.id, (on) => (gitUi.branches = on ? repo.id : null)}
        anchor={branchButton}
        offset={10}
        alignOffset={6}
        onpick={pickBranch}
        onremote={(remote, branch) => repo.switchTo({ kind: 'remote', remote, name: branch })}
        oncreate={(branch) => void repo.branch(branch)}
      />
    {/if}
  </div>
  {#if repo}
    <!-- svelte-ignore a11y_interactive_supports_focus (its tools have the focus) -->
    <div
      bind:this={bar}
      role="toolbar"
      aria-label={t('git.tool.label')}
      class="flex min-w-0 flex-1 items-center justify-center gap-0.5 @max-[860px]/content:justify-start"
      {onkeydown}
      {onfocusin}
    >
      {#each shown as tool, i (tool === '|' ? i : tool)}
        {#if tool === '|'}
          <Divider vertical />
        {:else}
          {@const state = tools?.[tool]}
          {@const run = running(tool)}
          <ToolButton
            id={tool}
            icon={ICONS[tool]}
            label={t(LABELS[tool])}
            tip={state?.tip ?? ''}
            keys={KEYS[tool]}
            hot={state?.hot ?? false}
            why={state?.why}
            running={run !== null}
            disabled={state === undefined || repo.busy(HOLDS[tool])}
            onclick={(e) => press(tool, e.currentTarget)}
            oncancel={cancelOf(run)}
          />
        {/if}
      {/each}
      <Divider vertical />
      <ToolButton
        id="find"
        icon={filtered > 0 ? ListFilter : Search}
        label={t(filtered > 0 ? 'git.find.filtered' : 'git.find.tool')}
        tip={filtered > 0
          ? t('git.find.filteredTip', {
              what: summaryOf(repo.find.conditions, repo.focus, repo.find.search !== null),
            })
          : t('git.find.toolTip')}
        keys={['Ctrl', 'F']}
        on={repo.find.shown === 'open'}
        badge={filtered}
        onclick={toggleFind}
      />
    </div>
  {/if}
  <div class="w-(--git-column,364px) shrink-0 @max-[860px]/content:hidden"></div>
</div>

<style>
  :global(.selector),
  /* The caption's named size brings a line height of its own. */
  .caption {
    line-height: 1.3;
  }
</style>
