<script lang="ts">
  // The buttons of the right column, in the frame row's layout group (TitleBar), always in that one
  // place: they do not move when a pane opens or closes, so the focus stays on the one pressed. The
  // standard ones are the same four beside every tab that has the column, anchored at the group's
  // end so that they stand at one x in every tab; while the project's New chat is the head, which has
  // no chat yet, the project's two; none beside a tab without the column. A tab that adds panes of
  // its own (Git's Commit details) has their buttons as a group before them, 12 px of air between
  // and no line. Esc on the button of a pane that floats closes it, as Esc in it does.
  import { PanelButton } from '$lib/components/ui';
  import { git } from '$lib/git';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TabKind } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { EXTRAS_OF, type ColumnId } from '$lib/stores/layout.svelte';
  import { panelContext } from './panel';
  import { EXTRAS, PANELS, type PanelEntry } from './registry';

  const t = i18n.t;

  /** The name of a kind of tab's own group. */
  const GROUPS: Partial<Record<TabKind, MessageKey>> = { git: 'shell.tab.gitAlone' };

  let context = $derived(panelContext());
  // Whether the project's folder is a repository decides whether Changes has a button.
  $effect(() => {
    const id = context.projectId;
    if (id) return git.attach(id);
  });
  let kind = $derived(layout.active.kind);
  let extras = $derived((EXTRAS_OF[kind] ?? []).map((id) => EXTRAS[id]).filter((p) => layout.fits(p.id)));
  let shown = $derived(PANELS.filter((panel) => layout.fits(panel.id)));

  function onkeydown(event: KeyboardEvent, id: ColumnId): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!layout.floats || layout.panelShown !== id) return;
    event.preventDefault();
    layout.closePanel();
  }
</script>

{#snippet button(panel: PanelEntry)}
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
{/snippet}

{#if extras.length > 0}
  <!-- 12 px of air before the standard ones, with the layout group's own 2. -->
  <div
    class="mr-2.5 flex shrink-0 items-center gap-0.5"
    role="group"
    aria-label={t(GROUPS[kind] ?? 'shell.panel.buttons')}
    data-panel-extras
  >
    {#each extras as panel (panel.id)}{@render button(panel)}{/each}
  </div>
{/if}
{#if shown.length > 0}
  <div class="flex shrink-0 items-center gap-0.5" role="group" aria-label={t('shell.panel.buttons')}>
    {#each shown as panel (panel.id)}{@render button(panel)}{/each}
  </div>
{/if}
