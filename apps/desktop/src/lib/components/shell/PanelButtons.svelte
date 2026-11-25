<script lang="ts">
  // The four buttons of the right panel (shell.md 2.6): in the header of the tab while no panel is
  // open, else in the panel's own, always 8 px from the same corner.
  import { PanelButton } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { PanelId } from '$lib/stores/layout.svelte';
  import { focusPanelButton, panelContext } from './panel';
  import { PANELS } from './registry';

  const t = i18n.t;

  let context = $derived(panelContext());

  function toggle(id: PanelId): void {
    layout.togglePanel(id);
    // The buttons change their place with it; the focus goes along.
    void focusPanelButton(id);
  }
</script>

<div class="flex shrink-0 items-center gap-0.5" role="group" aria-label={t('shell.panel.buttons')}>
  {#each PANELS as panel (panel.id)}
    <PanelButton
      label={t(panel.label)}
      icon={panel.icon}
      on={layout.panelShown === panel.id}
      mark={panel.mark?.(context) ?? null}
      onclick={() => toggle(panel.id)}
      data-measure="panel-button"
      data-panel-button={panel.id}
    />
  {/each}
</div>
