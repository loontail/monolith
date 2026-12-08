<script lang="ts">
  // The Git head's Filters: a tool that opens the refs of the checkout on screen (`RefsList`: its
  // filter and +, branches, pull requests, worktrees, stashes and tags, with their menus, Solo and
  // Hide) in a popover under it, its right edge under the tool's, 320 wide and as high as the window
  // lets it, scrolling in itself. It opens as the mouse's button goes down, as the branch's step in
  // the head does (`pressOpen`), and with ArrowDown. Latched on while it is open; while branches are
  // in Solo or hidden in the graph, how many in its pill and which in its tooltip. Esc, a second press
  // or a press outside closes it; the focus goes back to the tool. Where the head is at its shortest
  // the tool is an item of its ⋯ menu (`folded`), and the popover hangs from that.
  import { Popover, pressOpen } from '$lib/components/ui';
  import { ListFilter } from '$lib/components/ui/icons';
  import { NO_CONDITIONS } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { capsOf } from '$lib/keys/chord';
  import { summaryOf } from './find/words';
  import RefsList from './RefsList.svelte';
  import ToolButton from './ToolButton.svelte';
  import { FILTERS_CHORD } from './toolbar';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** The head has room for its name. */
    words: boolean;
    /** No room for the tool: the popover hangs from this, the head's ⋯. */
    folded?: HTMLElement | null;
  }

  let { projectId, repo, words, folded = null }: Props = $props();
  const t = i18n.t;

  let tool = $state<HTMLButtonElement | null>(null);
  let button = $derived(folded ?? tool);
  let open = $derived(gitUi.refs === repo.id);
  /** The branches in Solo, or hidden. */
  let focused = $derived(repo.focus?.names.length ?? 0);

  function toggle() {
    gitUi.refs = open ? null : repo.id;
  }
  const press = pressOpen(toggle, () => open);
</script>

{#if !folded}
  <ToolButton
    bind:ref={tool}
    id="filters"
    icon={ListFilter}
    label={t('git.tool.filters')}
    tip={repo.focus
      ? t('git.find.filteredTip', { what: summaryOf(NO_CONDITIONS, repo.focus) })
      : t('git.tool.filtersTip')}
    keys={capsOf(FILTERS_CHORD)}
    {words}
    on={open}
    badge={focused}
    aria-haspopup="dialog"
    aria-expanded={open}
    onpointerdown={press.onpointerdown}
    onkeydown={press.onkeydown}
    onclick={press.onclick}
  />
{/if}
{#if open && button}
  <!-- The tool is no press outside it: its own click closes it. -->
  <Popover.Root
    bind:open={
      () => true,
      (on) => {
        if (!on && gitUi.refs === repo.id) gitUi.refs = null;
      }
    }
  >
    <Popover.Content
      width={320}
      anchor={button}
      keep={button}
      align="end"
      label={t('git.tool.filters')}
      data-git-refs-pop
    >
      <RefsList {projectId} {repo} ondone={() => (gitUi.refs = null)} />
    </Popover.Content>
  </Popover.Root>
{/if}
