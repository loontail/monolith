<script lang="ts">
  // Settings › Accounts › <account> › Extensions (W4-06; docs/design/extensions.md "Library").
  // Opening it reads files only; the CLI is asked on a click (C4, C12). A managed policy makes
  // everything read-only (C8), and the adopted default login asks once more per change (D5).
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import Info from '@lucide/svelte/icons/info';
  import Lock from '@lucide/svelte/icons/lock';
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { LIBRARY_TABS, TAB_KINDS, type LibraryTab } from '$lib/library/model';
  import { hasEffect } from '$lib/policy/model';
  import { app, library, policy } from '$lib/stores';
  import ActionDialog from './ActionDialog.svelte';
  import FilesTab from './FilesTab.svelte';
  import HooksTab from './HooksTab.svelte';
  import CatalogTab from './CatalogTab.svelte';
  import MarketplacesTab from './MarketplacesTab.svelte';
  import OptionsDialog from './OptionsDialog.svelte';
  import PluginsTab from './PluginsTab.svelte';
  import ServersTab from './ServersTab.svelte';

  const t = i18n.t;
  let label = $derived((library.profileId && app.profile(library.profileId)?.label) || '');

  // The policy view the badges use already; a read of a few settings files, no process.
  $effect(() => {
    void policy.ensure(library.profileId, library.projectId);
  });
  let view = $derived(policy.view(library.profileId, library.projectId) ?? policy.view(library.profileId));
  let locked = $derived(hasEffect(view, 'extensionsReadOnly'));
  let restricted = $derived(hasEffect(view, 'mcpRestricted'));
  // `managed-mcp.json` has exclusive control: no server can be added. The other MCP keys are
  // judged per server, in the dialog that adds it.
  let noMcpAdds = $derived(view?.keys.some((k) => k.key === 'managed-mcp.json') ?? false);

  function pickProject(id: string): void {
    if (library.profileId) void library.show(library.profileId, id || null);
  }
</script>

<div data-library={library.profileId}>
  <div class="mb-2 flex items-center gap-2">
    <button
      type="button"
      class="-ml-1.5 flex h-7 items-center gap-0.5 rounded-md px-1 text-[12.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
      onclick={() => library.close()}
      data-library-back
    >
      <ChevronLeft class="size-3.5" />{t('library.back')}
    </button>
    <h2 class="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">
      {t('library.title', { account: label })}
    </h2>
    <select
      class="mr-8 h-7 max-w-48 shrink-0 rounded-md border border-border bg-input px-1.5 text-[12px] text-foreground outline-none focus-visible:border-foreground/50"
      aria-label={t('library.project')}
      value={library.projectId ?? ''}
      onchange={(e) => pickProject(e.currentTarget.value)}
      data-library-project
    >
      <option value="">{t('library.accountOnly')}</option>
      {#each app.projects as project (project.id)}
        <option value={project.id}>{project.name}</option>
      {/each}
    </select>
  </div>

  {#if !library.available}
    <p class="text-[12.5px] text-muted-foreground">{t('library.unavailable')}</p>
  {:else}
    {#if locked || restricted}
      <p class="mb-2 flex items-start gap-1.5 text-[12px] leading-5 text-body" data-library-locked>
        <Lock class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        {[locked ? t('library.locked') : '', restricted ? t('library.mcpRestricted') : '']
          .filter(Boolean)
          .join(' ')}
      </p>
    {/if}
    {#if library.opened?.ownSetup}
      <p
        class="mb-2 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground"
        data-own-setup-note
      >
        <Info class="mt-0.5 size-3.5 shrink-0" />{t('library.ownSetup')}
      </p>
    {/if}
    {#if library.openError}
      <p class="mb-2 text-[12.5px] text-state-error" role="alert">
        {t('library.openFailed', { message: library.openError.message })}
      </p>
    {/if}

    <Tabs.Root
      value={library.tab}
      onValueChange={(v) => (library.tab = v as LibraryTab)}
      class="flex min-w-0 flex-col"
    >
      <Tabs.List
        class="mb-3 gap-0.5 overflow-x-auto border-b border-border pb-1.5"
        aria-label={t('library.tabs')}
      >
        {#each LIBRARY_TABS as tab (tab.id)}
          <Tabs.Trigger value={tab.id} class="h-6 px-1.5 text-[12px]" data-library-tab={tab.id}>
            {t(tab.label)}
          </Tabs.Trigger>
        {/each}
      </Tabs.List>
      {#each LIBRARY_TABS as tab (tab.id)}
        <Tabs.Content value={tab.id}>
          <!-- Only the open tab exists: a hidden one would still be in the page. -->
          {#if library.tab === tab.id}
            {#if tab.id === 'library'}<CatalogTab {locked} />
            {:else if tab.id === 'plugins'}<PluginsTab {locked} />
            {:else if tab.id === 'marketplaces'}<MarketplacesTab {locked} />
            {:else if tab.id === 'servers'}<ServersTab locked={noMcpAdds} />
            {:else if tab.id === 'hooks'}<HooksTab />
            {:else}<FilesTab kinds={TAB_KINDS[tab.id] ?? []} />
            {/if}
          {/if}
        </Tabs.Content>
      {/each}
    </Tabs.Root>
  {/if}
</div>

<ActionDialog />
<OptionsDialog />
