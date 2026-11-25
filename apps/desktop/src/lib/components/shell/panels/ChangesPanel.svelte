<script lang="ts">
  // The Changes panel until GT-2 draws it: the project's repositories, and what the open chat
  // changed while it is a chat of this project.
  import { EmptyState, Tabs } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import ChangesTab from '../../chat/panel/ChangesTab.svelte';
  import GitPanel from '../../git/GitPanel.svelte';
  import type { PanelContext } from '../registry';
  import { panelViews } from './state.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let project = $derived(context.projectId);
  let chat = $derived(context.chat?.session.projectId === project ? context.chat : null);
  let items = $derived([
    ...(project ? [{ value: 'git' as const, label: t('layout.git') }] : []),
    ...(chat ? [{ value: 'chat' as const, label: t('panel.changes') }] : []),
  ]);
  let view = $derived(
    items.some((i) => i.value === panelViews.changes) ? panelViews.changes : items[0]?.value,
  );
  let cwd = $derived(context.session?.init?.cwd ?? (project ? (app.project(project)?.path ?? null) : null));
</script>

{#if items.length === 0}
  <EmptyState text={t('shell.panel.noProject')} />
{:else}
  {#if items.length > 1}
    <Tabs
      {items}
      value={view}
      label={t('shell.panel.changes')}
      onchange={(id) => (panelViews.changes = id)}
    />
  {/if}
  {#if view === 'chat'}
    <ChangesTab session={context.session ?? undefined} {cwd} />
  {:else if project}
    {#key project}<GitPanel projectId={project} chat={chat ?? undefined} />{/key}
  {/if}
{/if}
