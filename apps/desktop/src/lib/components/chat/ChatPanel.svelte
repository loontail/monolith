<script lang="ts">
  // The chat's side panel (docs/design/chat-structured.md 5): Changes (edits of this chat
  // per file), Todos (the latest list), Usage (tokens, context, the cost estimate, plan
  // limits as of when they were reported). The tabs are a registry (W2-00b): PANEL_TABS in
  // stores/ui.svelte.ts and their views in ./panel/tabs.ts.
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { PANEL_TABS } from '$lib/stores/ui.svelte';
  import { PANEL_TAB_VIEWS, shownTabs } from './panel/tabs';

  let { session, cwd }: { session: LiveSession | undefined; cwd: string | null } = $props();
  const t = i18n.t;

  let tabs = $derived(shownTabs(PANEL_TABS, session));
  // A tab that has nothing to show for this chat falls back to the first one.
  let current = $derived(
    tabs.some((tab) => tab.id === ui.panelTab) ? ui.panelTab : (tabs[0]?.id ?? 'changes'),
  );
</script>

<aside
  aria-label={t('panel.label')}
  class="flex w-[340px] shrink-0 flex-col border-l border-border bg-sidebar max-[1100px]:w-[290px]"
>
  <Tabs.Root
    value={current}
    onValueChange={(value) => (ui.panelTab = value as typeof ui.panelTab)}
    class="flex min-h-0 flex-1 flex-col"
  >
    <div class="flex h-[52px] shrink-0 items-center overflow-x-auto border-b border-border px-2.5">
      <Tabs.List class="gap-0.5">
        {#each tabs as tab (tab.id)}
          <Tabs.Trigger value={tab.id}>{t(tab.label)}</Tabs.Trigger>
        {/each}
      </Tabs.List>
    </div>

    {#each tabs as tab (tab.id)}
      {@const View = PANEL_TAB_VIEWS[tab.id]}
      <Tabs.Content value={tab.id} class="flex min-h-0 flex-1 flex-col">
        <View {session} {cwd} />
      </Tabs.Content>
    {/each}
  </Tabs.Root>
</aside>
