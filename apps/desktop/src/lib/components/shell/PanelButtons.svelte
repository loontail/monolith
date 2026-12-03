<script lang="ts">
  // The buttons of the right panel, in the frame row's layout group (TitleBar), always in that one
  // place: they do not move when a panel opens or closes, so the focus stays on the one pressed.
  // Four while a chat is the head of the set of tabs; while its project's New chat is, which has no
  // chat yet, the project's two; none beside a tab without panels. Esc on the button of a panel that
  // floats closes it, as Esc in it does.
  import { PanelButton } from '$lib/components/ui';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { PanelId } from '$lib/stores/layout.svelte';
  import { panelContext } from './panel';
  import { PANELS } from './registry';

  const t = i18n.t;

  let context = $derived(panelContext());
  // Whether the project's folder is a repository decides whether Changes has a button.
  $effect(() => {
    const id = context.projectId;
    if (id) return git.attach(id);
  });
  let shown = $derived(PANELS.filter((panel) => layout.fits(panel.id)));

  function onkeydown(event: KeyboardEvent, id: PanelId): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!layout.floating || layout.panelShown !== id) return;
    event.preventDefault();
    layout.closePanel();
  }
</script>

{#if shown.length > 0}
  <div class="flex shrink-0 items-center gap-0.5" role="group" aria-label={t('shell.panel.buttons')}>
    {#each shown as panel (panel.id)}
      <PanelButton
        label={t(panel.label)}
        icon={panel.icon}
        on={layout.panelShown === panel.id}
        mark={panel.mark?.(context) ?? null}
        onclick={() => layout.togglePanel(panel.id)}
        onkeydown={(event: KeyboardEvent) => onkeydown(event, panel.id)}
        data-measure="panel-button"
        data-panel-button={panel.id}
      />
    {/each}
  </div>
{/if}
