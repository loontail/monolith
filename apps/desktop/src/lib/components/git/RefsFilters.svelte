<script lang="ts">
  // The Git head's Filters: a tool that opens the refs of the checkout on screen in a popover under
  // it (its left edge under the tool's, or its right edge where it would pass the head's end), as one
  // of the lab's designs (`gitfilters`): 'a' one panel, its groups a rail beside the chosen group's
  // list (`RefsPanel`); 'b' one list of every group under headings that stay at its top
  // (`RefsList` `sections`); 'c' the groups as tabs over one list (`RefsTabs`). Each has a filter
  // across its groups and the + of what can be made, each branch's Solo and Hide, and at its foot,
  // while branches are in Solo or hidden, what filters the graph and Show all (`RefsFocus`); at most
  // 70 % of the window high, its list scrolling inside it. The tool opens it as the mouse's button
  // goes down, as a menu's trigger does (`pressOpen`), and with ArrowDown; the focus goes into its
  // filter. Latched on while it is open; while branches are in Solo or hidden in the graph, how many
  // in its pill and which in its tooltip. Esc, a second press or a press outside closes it; the
  // focus goes back to the tool. Where the head is at its shortest the tool is an item of its ⋯ menu
  // (`folded`), and the popover hangs from that.
  import { Popover, pressOpen } from '$lib/components/ui';
  import { ListFilter } from '$lib/components/ui/icons';
  import { labVariant } from '$lib/dev/lab.svelte';
  import { NO_CONDITIONS } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { capsOf } from '$lib/keys/chord';
  import { summaryOf } from './find/words';
  import RefsFocus from './RefsFocus.svelte';
  import RefsList from './RefsList.svelte';
  import RefsPanel from './RefsPanel.svelte';
  import RefsTabs from './RefsTabs.svelte';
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
  /** Which of the lab's designs shows. */
  let variant = $derived(labVariant('gitfilters'));
  /** Px the popover is wide: the panel's rail and list, one list, or the tabs' row. */
  let width = $derived(variant === 'b' ? 400 : variant === 'c' ? 520 : 560);
  /**
   * Which edge of the popover stands under the button's, read as it opens: its left edge, unless its
   * width would pass the head's end (Filters stands at the head's end), then its right edge.
   */
  let align = $derived.by<'start' | 'end'>(() => {
    if (!open || !button) return 'start';
    const head = button.closest<HTMLElement>('[data-git-toolbar]');
    if (!head) return 'start';
    return button.getBoundingClientRect().left + width <= head.getBoundingClientRect().right
      ? 'start'
      : 'end';
  });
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
      {width}
      anchor={button}
      keep={button}
      {align}
      label={t('git.tool.filters')}
      data-git-refs-pop={variant}
    >
      {#if variant === 'b'}
        <!-- At most 70 % of the window's height, and what the window leaves under its button. -->
        <div
          class="flex max-h-[min(calc(70vh-14px),calc(var(--bits-popover-content-available-height)-14px))] min-h-0 flex-col"
        >
          <RefsList {projectId} {repo} sections ondone={() => (gitUi.refs = null)} />
          {#if repo.focus}
            <div
              class="-mx-1.5 mt-1.5 h-px shrink-0 bg-line glass:-mx-[3px] glass:bg-rim"
              aria-hidden="true"
            ></div>
            <RefsFocus {repo} class="-mb-0.5 mt-1" />
          {/if}
        </div>
      {:else if variant === 'c'}
        <RefsTabs {projectId} {repo} ondone={() => (gitUi.refs = null)} />
      {:else}
        <RefsPanel {projectId} {repo} ondone={() => (gitUi.refs = null)} />
      {/if}
    </Popover.Content>
  </Popover.Root>
{/if}
