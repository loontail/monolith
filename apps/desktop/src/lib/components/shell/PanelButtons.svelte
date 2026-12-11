<script lang="ts">
  // The buttons of the right column, in the frame row's layout group (TitleBar), always in that one
  // place: they do not move when a pane opens or closes, so the focus stays on the one pressed. The
  // standard ones are the same four beside every tab that has the column, anchored at the group's
  // end so that they stand at one x in every tab; while the project's New chat is the head, which has
  // no chat yet, the project's two; none beside a tab without the column. A pane a tab adds of its
  // own (Git's Commit details) has no button here: the tab opens it from within (a click on a
  // commit), and no button is lit while it shows, nor while the graph lays Changes over the column
  // (a click on the uncommitted changes): the lit one is the user's panel, the same beside every tab.
  // Esc on the lit button of a column that floats closes it, as Esc in it does.
  import { PanelButton } from '@monolith/design-system';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { ColumnId } from '$lib/stores/layout.svelte';
  import { panelContext } from './panel';
  import { PANELS, type PanelEntry } from './registry';

  const t = i18n.t;

  let context = $derived(panelContext());
  // Whether the project's folder is a repository decides whether Changes has a button.
  $effect(() => {
    const id = context.projectId;
    if (id) return git.attach(id);
  });
  let shown = $derived(PANELS.filter((panel) => layout.fits(panel.id)));

  function onkeydown(event: KeyboardEvent, id: ColumnId): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!layout.floats || layout.panelLit !== id) return;
    event.preventDefault();
    layout.closePanel();
  }
</script>

{#snippet button(panel: PanelEntry)}
  <PanelButton
    label={t(panel.label)}
    icon={panel.icon}
    on={layout.panelLit === panel.id}
    mark={panel.mark?.(context) ?? null}
    onclick={() => layout.togglePanel(panel.id)}
    onkeydown={(event: KeyboardEvent) => onkeydown(event, panel.id)}
    data-measure="panel-button"
    data-panel-button={panel.id}
  />
{/snippet}

{#if shown.length > 0}
  <!-- As far apart as everything else in the title row. -->
  <div class="flex shrink-0 items-center gap-1.5" role="group" aria-label={t('shell.panel.buttons')}>
    {#each shown as panel (panel.id)}{@render button(panel)}{/each}
  </div>
{/if}
