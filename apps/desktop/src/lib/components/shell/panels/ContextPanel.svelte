<script lang="ts">
  // The Context panel until CT-1 draws it: what the chat's CLI has loaded, what its context
  // holds, and the folders the chat was given besides its own (until Settings, Projects has
  // them).
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { ContextTab } from '$lib/stores/layout.svelte';
  import ExtensionsTab from '../../extensions/ExtensionsTab.svelte';
  import FoldersTab from '../../chat/panel/FoldersTab.svelte';
  import UsageTab from '../../chat/panel/UsageTab.svelte';
  import type { PanelContext } from '../registry';
  import InnerTabs from './InnerTabs.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let session = $derived(context.session ?? undefined);
  let given = $derived((session?.options.addDirs?.length ?? 0) > 0);
  /** The folders are asked for; they are no tab of the panel to come. */
  let folders = $state(false);
  let items = $derived([
    { id: 'loaded', label: t('panel.extensions') },
    { id: 'usage', label: t('panel.usage') },
    ...(given ? [{ id: 'folders', label: t('panel.folders') }] : []),
  ]);
  let view = $derived(given && folders ? 'folders' : layout.context.tab === 'usage' ? 'usage' : 'loaded');

  // Asked for a tab of its own: the folders give way.
  $effect(() => {
    void layout.context;
    folders = false;
  });

  function pick(id: string): void {
    if (id !== 'folders') layout.setContext({ tab: id as ContextTab });
    folders = id === 'folders';
  }
</script>

{#if !context.chat}
  <p class="p-4 text-base text-muted">{t('shell.panel.noChat')}</p>
{:else}
  <div class="h-8 shrink-0 border-b border-line px-3">
    <InnerTabs {items} active={view} label={t('shell.panel.context')} onselect={pick} />
  </div>
  {#if view === 'usage'}
    <UsageTab {session} cwd={null} />
  {:else if view === 'folders'}
    <FoldersTab {session} cwd={null} />
  {:else}
    <ExtensionsTab {session} cwd={null} />
  {/if}
{/if}
