<script lang="ts">
  // The code actions at the caret (Ctrl+., W4-10), preferred and quick fixes first, in the design
  // system's menu under the caret. Picking one shows its edit as a preview (nothing writes before
  // Apply) or runs its command, whose edits come back to the same preview. Esc or a click outside
  // picks nothing and gives the caret back.
  import { Menu } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { lspUi } from '$lib/workspace/lsp/ui.svelte';

  const t = i18n.t;
  let pending = $derived(lspUi.actions);

  /** The menu closed: without a pick nothing runs, and the editor has the caret again. */
  function shut(): void {
    const left = lspUi.actions;
    if (!left) return;
    lspUi.choose(null);
    left.back?.();
  }

  function choose(index: number): void {
    const action = pending?.items[index];
    if (action) lspUi.choose(action);
  }
</script>

<Menu.Root
  bind:open={
    () => pending !== null,
    (next) => {
      if (!next) shut();
    }
  }
  kind="action"
>
  <Menu.Trigger>
    {#snippet child({ props })}
      <!-- Where the caret is: the menu stands under it. -->
      <span
        {...props}
        aria-hidden="true"
        tabindex="-1"
        class="pointer-events-none fixed size-0"
        style:left="{pending?.at.x ?? 0}px"
        style:top="{pending?.at.y ?? 0}px"
      ></span>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content label={t('intel.actions.label')} maxPicks={12}>
    <Menu.Label>{t('intel.actions.label')}</Menu.Label>
    {#each pending?.items ?? [] as action, i (i)}
      <Menu.Item
        why={action.disabled?.reason}
        detail={action.isPreferred ? t('intel.actions.preferred') : undefined}
        tone="faint"
        onselect={() => choose(i)}
      >
        {action.title}
      </Menu.Item>
    {/each}
  </Menu.Content>
</Menu.Root>
