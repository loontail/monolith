<script lang="ts">
  // The Changes window's branch, after its name in its head, in every place: the branch's sign and its
  // whole name as far as the head has room (what a detached HEAD is at, by a commit's sign), and a
  // chevron: the branch menu (`BranchMenu`, to switch: Recent, the field that finds or makes one, each
  // branch's menu) opens under it. Inside Git that menu is the tab's (Alt+B opens it here too, while
  // the window shows); beside a chat it is the window's own, of the checkout it shows. A plate under
  // the pointer and while the menu is open. Until the checkout is read, its words alone: nothing to
  // press or to Tab to.
  import { CutText, Pressable, Tip } from '@monolith/design-system';
  import { Branch, ChevronDown, GitCommitHorizontal } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git } from '$lib/git';
  import { checkOut } from '$lib/git/open';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import type { PanelContext } from '../../shell/registry';
  import BranchMenu from '../BranchMenu.svelte';
  import { ChangesCheckout } from './checkout.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  /** Its words on the head's baseline, the window's name's: the icons centred beside them. */
  const BOX = 'ml-2 flex h-7 min-w-0 shrink items-baseline gap-1.5 rounded-sm px-2 py-1 text-muted';

  const checkout = new ChangesCheckout(() => context);
  let projectId = $derived(checkout.projectId);
  let repo = $derived(checkout.repo);
  let listed = $derived(checkout.listed);
  let head = $derived(listed ? (git.repo(listed.id)?.head ?? listed.brief?.head ?? null) : null);
  let detached = $derived(head?.kind === 'detached');
  /** The branch, or what a detached HEAD is at (its tag, else its first digits). */
  let branch = $derived(listed ? visibleText(head?.label ?? listed.head ?? '') : '');
  let says = $derived(detached ? t('git.panel.detached', { head: branch }) : `${t('git.branch')}: ${branch}`);

  /** Beside a chat the menu is the window's own. */
  let own = $state(false);
  let ref = $state<HTMLButtonElement | null>(null);
  let open = $derived(checkout.where === 'tab' ? repo !== null && gitUi.branches === repo.id : own);
  // Another checkout under it closes the window's menu.
  $effect(() => {
    void repo;
    own = false;
  });

  function toggle() {
    if (!repo) return;
    if (checkout.where === 'tab') gitUi.branches = gitUi.branches === repo.id ? null : repo.id;
    else own = !own;
  }

  /** Enter, Space and ↓ open the menu, as a menu's button does. */
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' || event.altKey || event.ctrlKey || event.metaKey || open) return;
    event.preventDefault();
    toggle();
  }
</script>

{#snippet words()}
  {@const Icon = detached ? GitCommitHorizontal : Branch}
  <Icon size={16} class="shrink-0 self-center" />
  <CutText text={branch} class="text-fg" data-git-branch-name />
{/snippet}

{#if projectId && branch !== ''}
  <Tip text={says} names>
    {#snippet children({ props: tipProps })}
      {#if repo}
        <Pressable
          bind:ref
          {...tipProps}
          class={cn(
            BOX,
            'transition-colors over:bg-hover over:text-fg down:veil-pressed aria-expanded:bg-hover aria-expanded:text-fg',
          )}
          aria-label={says}
          aria-haspopup="dialog"
          aria-expanded={open}
          onclick={toggle}
          {onkeydown}
          data-git-branch="button"
        >
          {@render words()}
          <ChevronDown size={12} class="shrink-0 self-center" />
        </Pressable>
      {:else}
        <span {...tipProps} class={BOX} data-git-branch="plain">{@render words()}</span>
      {/if}
    {/snippet}
  </Tip>
{/if}

{#if checkout.where === 'panel' && repo && projectId && own}
  {@const shown = repo}
  {@const project = projectId}
  <BranchMenu
    repo={shown}
    mode="switch"
    projectId={project}
    anchor={ref}
    keep={ref}
    bind:open={own}
    onpick={(b) => {
      if (!b.current) checkOut(project, shown, b.name);
    }}
    onremote={(remote, name) => shown.switchTo({ kind: 'remote', remote, name })}
    oncreate={(name) => void shown.branch(name)}
  />
{/if}
