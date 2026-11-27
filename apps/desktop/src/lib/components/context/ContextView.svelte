<script lang="ts">
  // The Context panel (context-tools.md 2.0): Loaded, Usage and Log of the chat of the first tab. The
  // tab and the open groups stay with the window (`layout.context`); `ui.openContext(tab, item)`
  // opens a tab, the item's group and the item. While it shows, `ContextReads` is the one thing that
  // asks the chat's CLI for anything.
  import { tick, untrack } from 'svelte';
  import { EmptyState, LoadingState, PanelBody, Tabs } from '$lib/components/ui';
  import { trackContextReads } from '$lib/context/reads.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { ContextTab } from '$lib/stores/layout.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import type { PanelContext } from '../shell/registry';
  import LoadedTab from './LoadedTab.svelte';
  import LogTab from './LogTab.svelte';
  import { showDetail } from './refocus';
  import UsageTab from './UsageTab.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;
  const id = $props.id();

  let session = $derived(context.chat ? context.session : null);
  let tab = $derived(layout.context.tab);
  let body: HTMLElement | null = $state(null);
  let items = $derived([
    { value: 'loaded' as const, label: t('ctx.tab.loaded') },
    { value: 'usage' as const, label: t('ctx.tab.usage') },
    { value: 'log' as const, label: t('ctx.tab.log') },
  ]);

  const reads = trackContextReads(() => ({ session, chat: context.chat, open: true, tab }));

  /** The group an item is in. */
  const GROUP: Readonly<Record<string, string>> = {
    server: 'mcp',
    skill: 'skills',
    hook: 'hooks',
    plugin: 'plugins',
    session: 'session',
  };

  async function reveal(s: LiveSession, item: string): Promise<void> {
    const group = GROUP[item.split(':')[0] ?? ''];
    if (!group) return;
    if (!layout.context.open.includes(group)) layout.setContext({ open: [...layout.context.open, group] });
    if (group === 'session') {
      await tick();
      body?.querySelector('[data-group="session"]')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    s.parts.context.openItem = item;
    await tick();
    // A skill past the first ones stands behind "Show all".
    if (group === 'skills' && !body?.querySelector(`[data-item="${CSS.escape(item)}"]`))
      s.parts.context.showAll = true;
    await showDetail(item);
  }

  $effect(() => {
    const focus = layout.panelFocus('context');
    const s = session;
    if (!focus || !s) return;
    untrack(() => {
      layout.takePanelFocus('context');
      if (focus.item) void reveal(s, focus.item);
    });
  });
</script>

{#if !context.chat}
  <EmptyState text={t('shell.panel.noChat')} />
{:else}
  <Tabs
    {items}
    value={tab}
    label={t('ctx.tabs')}
    controls="{id}-body"
    onchange={(next: ContextTab) => layout.setContext({ tab: next })}
  />
  <PanelBody bind:ref={body} id="{id}-body" data-context-tab={tab}>
    {#if !session}
      <LoadingState scale="row" text={t('ctx.reading')} />
    {:else if tab === 'usage'}
      <UsageTab {session} />
    {:else if tab === 'log'}
      <LogTab {session} scroller={body} />
    {:else}
      <LoadedTab {session} chat={context.chat} {reads} />
    {/if}
  </PanelBody>
{/if}
