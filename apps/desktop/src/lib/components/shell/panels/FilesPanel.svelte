<script lang="ts">
  // The Files panel until FE-2 draws it: the project's tree, find in files, and the language
  // servers' problems and references. A command that opens the panel says which, and what to find.
  import { untrack } from 'svelte';
  import { EmptyState, Tabs } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { askSearchFocus, searchSession } from '$lib/workspace/searchSession.svelte';
  import FileTree from '../../workspace/FileTree.svelte';
  import ProblemsPanel from '../../workspace/ProblemsPanel.svelte';
  import ReferencesList from '../../workspace/ReferencesList.svelte';
  import SearchPanel from '../../workspace/SearchPanel.svelte';
  import type { PanelContext } from '../registry';
  import { panelViews } from './state.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let project = $derived(context.projectId);
  let chat = $derived(context.chat?.session.projectId === project ? context.chat : null);
  const items = [
    { value: 'tree', label: t('layout.files') },
    { value: 'search', label: t('layout.search') },
    { value: 'problems', label: t('problems.panel') },
    { value: 'references', label: t('references.panel') },
  ] as const;

  $effect(() => {
    const focus = layout.panelFocus('files');
    const id = project;
    if (!focus || !id) return;
    untrack(() => {
      layout.takePanelFocus('files');
      if (focus.list) panelViews.files = focus.list;
      if (focus.find === undefined && focus.include === undefined && !focus.replace) return;
      const session = searchSession(id);
      if (focus.find) session.query = focus.find;
      if (focus.include !== undefined) {
        session.include = focus.include;
        session.showDetails = true;
      }
      if (focus.replace) session.showReplace = true;
      panelViews.files = 'search';
      askSearchFocus();
    });
  });
</script>

{#if !project}
  <EmptyState text={t('shell.panel.noProject')} />
{:else}
  <Tabs
    {items}
    value={panelViews.files}
    label={t('shell.panel.files')}
    onchange={(id) => (panelViews.files = id)}
  />
  {#key project}
    {#if panelViews.files === 'tree'}
      <FileTree projectId={project} chat={chat ?? undefined} />
    {:else if panelViews.files === 'search'}
      <SearchPanel projectId={project} chat={chat ?? undefined} />
    {:else if panelViews.files === 'problems'}
      <ProblemsPanel />
    {:else}
      <ReferencesList />
    {/if}
  {/key}
{/if}
