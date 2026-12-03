<script lang="ts">
  // The sync tools at the end of the Git tab's commit pane head, over the Commit they follow, where
  // the Changes panel has them too: Fetch, Pull and Push, or Publish without a remote. Icons; the one
  // that is due (`dueOf`) says it with its count ("Push ↑2", "Pull ↓1"), filled, or quieter while the
  // pane shows a main button of its own that can run (`main`: a Commit, a stash's Pop): one main
  // button on screen.
  import { git } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { dueOf, toolsOf, type Tool } from '$lib/git/tools';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import ToolButton from './ToolButton.svelte';
  import { cancelOf, HOLDS, ICONS, LABELS, pressTool, roving, runningOf } from './toolbar';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** The pane shows a main button of its own that can run (a Commit, a stash's Pop). */
    main?: boolean;
  }

  let { projectId, repo, main = false }: Props = $props();
  const t = i18n.t;

  let view = $derived(repo.view ?? git.view(projectId, 'tab'));
  let name = $derived(view ? git.nameOf(projectId, view) : '');
  let tools = $derived(toolsOf({ name, detail: repo.detail, refs: repo.refs, pull: gitUi.pull }));
  let remotes = $derived((repo.detail?.remotes.length ?? 0) > 0);
  let shown = $derived<readonly Tool[]>(remotes ? ['fetch', 'pull', 'push'] : ['publish']);
  let due = $derived(dueOf(repo.detail, tools));

  function wordOf(tool: Tool) {
    if (due?.tool !== tool) return undefined;
    const way = tool === 'pull' ? ('pull' as const) : tool === 'push' ? ('push' as const) : null;
    return {
      look: main ? ('quiet' as const) : ('primary' as const),
      count: way ? { way, n: due.n } : undefined,
    };
  }
</script>

{#if repo.detail}
  <!-- One Tab stop: the arrows go from tool to tool. -->
  <div
    role="toolbar"
    aria-label={t('git.tool.sync')}
    class="flex shrink-0 items-center gap-0.5"
    {@attach roving}
    data-git-sync
  >
    {#each shown as tool (tool)}
      {@const state = tools?.[tool]}
      {@const run = runningOf(repo, tool)}
      <ToolButton
        id={tool}
        icon={ICONS[tool]}
        label={t(LABELS[tool])}
        tip={state?.tip ?? ''}
        word={wordOf(tool)}
        why={state?.why}
        running={run !== null}
        disabled={state === undefined || repo.busy(HOLDS[tool])}
        onclick={(e) => pressTool(repo, tool, e.currentTarget)}
        oncancel={cancelOf(run)}
      />
    {/each}
  </div>
{/if}
