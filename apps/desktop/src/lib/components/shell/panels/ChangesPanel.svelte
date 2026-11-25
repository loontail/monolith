<script lang="ts">
  // The Changes panel until GT-2 draws it: the project's repositories, and what the open chat
  // changed while it is a chat of this project.
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import ChangesTab from '../../chat/panel/ChangesTab.svelte';
  import GitPanel from '../../git/GitPanel.svelte';
  import type { PanelContext } from '../registry';
  import InnerTabs from './InnerTabs.svelte';
  import { panelViews } from './state.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let project = $derived(context.projectId);
  let chat = $derived(context.chat?.session.projectId === project ? context.chat : null);
  let items = $derived([
    ...(project ? [{ id: 'git', label: t('layout.git') }] : []),
    ...(chat ? [{ id: 'chat', label: t('panel.changes') }] : []),
  ]);
  let view = $derived(items.some((i) => i.id === panelViews.changes) ? panelViews.changes : items[0]?.id);
  let cwd = $derived(context.session?.init?.cwd ?? (project ? (app.project(project)?.path ?? null) : null));
</script>

{#if items.length === 0}
  <p class="p-4 text-base text-muted">{t('shell.panel.noProject')}</p>
{:else}
  {#if items.length > 1}
    <div class="h-8 shrink-0 border-b border-line px-3">
      <InnerTabs
        {items}
        active={view ?? null}
        label={t('shell.panel.changes')}
        onselect={(id) => (panelViews.changes = id as typeof panelViews.changes)}
      />
    </div>
  {/if}
  {#if view === 'chat'}
    <ChangesTab session={context.session ?? undefined} {cwd} />
  {:else if project}
    {#key project}<GitPanel projectId={project} chat={chat ?? undefined} />{/key}
  {/if}
{/if}
