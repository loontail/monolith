<script lang="ts">
  // The account's installed plugins (W4-06): scope, what turned each one on or off, load
  // errors, MCP server names, and the changes a click may open a dialog for. Plugins of the
  // organization, synced ones and all of them under a managed policy are read-only (C8).
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Lock from '@lucide/svelte/icons/lock';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { changeScope, enabledBy, readOnlyPlugin, scopeKey } from '$lib/library/model';
  import type { LibraryPlugin } from '$lib/library/port';
  import { library } from '$lib/stores';
  import IconButton from '../../IconButton.svelte';
  import ListsBar from './ListsBar.svelte';

  let { locked }: { locked: boolean } = $props();
  const t = i18n.t;

  /** The project a change of this plugin runs in: none for the account's own scope. */
  const projectOf = (p: LibraryPlugin) => (changeScope(p) === 'user' ? null : library.projectId);
  const scopeText = (scope: string | null) => {
    const key = scopeKey(scope);
    return key ? t(key) : (scope ?? '');
  };

  function line(p: LibraryPlugin): string {
    const parts = [scopeText(p.scope), t(p.enabled ? 'library.plugin.on' : 'library.plugin.off')];
    const by = enabledBy(p.id, library.opened?.files.switches ?? []);
    if (by) parts.push(t('library.plugin.setBy', { scope: scopeText(by.scope) }));
    if (p.mcpServers.length > 0) parts.push(t('library.plugin.servers', { names: p.mcpServers.join(', ') }));
    return parts.filter(Boolean).join(' · ');
  }

  function change(p: LibraryPlugin, kind: 'enable' | 'disable' | 'uninstall'): void {
    const scope = changeScope(p);
    if (!scope) return;
    if (kind === 'uninstall') void library.plan({ kind, id: p.id, scope, keepData: false }, projectOf(p));
    else void library.plan({ kind, id: p.id, scope }, projectOf(p));
  }
</script>

<ListsBar />

{#if library.lists}
  {#if library.lists.installed.length === 0}
    <p class="py-2 text-[12.5px] text-muted-foreground">{t('library.plugins.none')}</p>
  {:else}
    <ul
      class="divide-y divide-border overflow-hidden rounded-lg border border-border"
      aria-label={t('library.tab.plugins')}
    >
      {#each library.lists.installed as p (`${p.id}\n${p.scope}`)}
        {@const changed = library.changes.get(p.id)}
        <li class="flex items-center gap-3 py-1.5 pr-1.5 pl-3" data-plugin-row={p.id}>
          <div class="min-w-0 flex-1">
            <p class="flex items-baseline gap-1.5 text-[12.5px]">
              <span class="truncate font-medium text-foreground">{p.name}</span>
              {#if p.version}<span class="shrink-0 text-[11px] text-faint">{p.version}</span>{/if}
              <span class="truncate text-[11.5px] text-muted-foreground">{p.origin}</span>
              {#if changed}
                <span class="shrink-0 text-[11px] text-state-attention" data-changed>
                  {t(`library.change.${changed}`)}
                </span>
              {/if}
            </p>
            <p class="truncate text-[11.5px] leading-4.5 text-muted-foreground">{line(p)}</p>
            {#if p.errorCount > 0}
              <p class="truncate text-[11.5px] leading-4.5 text-state-error" title={p.errors.join('\n')}>
                {p.errorCount === 1
                  ? t('library.plugin.errors.one')
                  : t('library.plugin.errors', { count: p.errorCount })}: {p.errors[0] ?? ''}
              </p>
            {/if}
          </div>
          {#if locked || readOnlyPlugin(p)}
            <span title={t(locked ? 'library.locked' : 'library.plugin.readOnly')} data-read-only>
              <Lock class="mr-1.5 size-3.5 text-faint" />
            </span>
          {:else}
            {#if p.hasUserConfig}
              <!-- A button, not a menu item: the store takes the user's own click only, and a
                   menu item's Enter is a scripted one. -->
              <Button
                variant="ghost"
                size="sm"
                class="h-6 px-2 text-[12px]"
                onclick={(e) => void library.openOptions(p.id, projectOf(p), e)}
                data-plugin-options={p.id}
              >
                {t('library.plugin.configure')}
              </Button>
            {/if}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}
                  <IconButton {...props} label={t('library.plugin.actions', { name: p.name })}>
                    <Ellipsis />
                  </IconButton>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end" class="w-48">
                <DropdownMenu.Item onSelect={() => change(p, p.enabled ? 'disable' : 'enable')}>
                  {t(p.enabled ? 'library.plugin.disable' : 'library.plugin.enable')}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item variant="destructive" onSelect={() => change(p, 'uninstall')}>
                  {t('library.plugin.uninstall')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
{/if}
