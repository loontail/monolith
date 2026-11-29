<script lang="ts">
  // The buttons of the right panel: in the header of the tab while no panel is
  // open, else in the panel's own, always 8 px from the same corner. Four while a chat is the head of
  // the set of tabs; while its project's New chat is, which has no chat yet, the project's two.
  import { PanelButton } from '$lib/components/ui';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { PanelId } from '$lib/stores/layout.svelte';
  import { focusPanelButton, panelContext } from './panel';
  import { PANELS } from './registry';

  const t = i18n.t;

  let context = $derived(panelContext());
  // Whether the project's folder is a repository decides whether Changes has a button.
  $effect(() => {
    const id = context.projectId;
    if (id) return git.attach(id);
  });
  let shown = $derived(PANELS.filter((panel) => layout.fits(panel.id)));

  function toggle(id: PanelId): void {
    layout.togglePanel(id);
    // The buttons change their place with it; the focus goes along.
    void focusPanelButton(id);
  }
</script>

<div class="flex shrink-0 items-center gap-0.5" role="group" aria-label={t('shell.panel.buttons')}>
  {#each shown as panel (panel.id)}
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
