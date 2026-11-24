<script lang="ts">
  // The language server in the status bar while its file tab is active (W4-10): its name and state, the file's problem
  // counts, and a menu with Problems, Restart, Stop and Output. Every item is a click.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { layout, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';
  import { problems } from '$lib/workspace/lsp/problems.svelte';
  import type { FileDoc } from '$lib/workspace/store.svelte';

  let { doc }: { doc: FileDoc } = $props();
  const t = i18n.t;

  let clients = $derived(activeLsp.clients);
  let key = $derived(clients?.entryKeyOf(doc.key) ?? null);
  let folder = $derived(clients?.stateOf(doc.key) ?? null);
  let server = $derived(folder?.kind === 'server' ? folder.server : null);
  let counts = $derived(problems.counts(layout.key));

  const STATUS: Readonly<Record<string, MessageKey>> = {
    starting: 'intel.status.starting',
    restarting: 'intel.status.restarting',
    running: 'intel.status.running',
    crashed: 'intel.status.crashed',
    stopped: 'intel.status.stopped',
    failed: 'intel.status.failed',
  };

  let label = $derived.by(() => {
    if (!folder) return null;
    if (server) return t(STATUS[server.status] ?? 'intel.status.running', { name: server.name });
    if (folder.kind === 'confirm') return t('intel.status.confirm');
    if (folder.kind === 'untrusted') return t('intel.status.untrusted');
    if (folder.kind === 'declined') return t('intel.status.declined');
    if (folder.kind === 'error') return t('intel.status.error', { message: folder.message });
    return null;
  });
  let dot = $derived(
    server?.status === 'running'
      ? 'bg-[var(--state-done)]'
      : server?.status === 'crashed' || server?.status === 'failed' || folder?.kind === 'error'
        ? 'bg-[var(--state-error)]'
        : 'bg-[var(--faint)]',
  );

  function showProblems(): void {
    ui.bottomPanel = 'problems';
    ui.bottomOpen = true;
  }
</script>

{#if label && key}
  <button
    type="button"
    class="flex items-center gap-1.5 rounded px-1 tabular-nums hover:bg-hover hover:text-body"
    title={t('intel.status.problems')}
    onclick={showProblems}
    data-footer-problems
  >
    <CircleAlert class="size-3" />{counts.errors}
    <TriangleAlert class="ml-1 size-3" />{counts.warnings}
  </button>
  <DropdownMenu.Root>
    <DropdownMenu.Trigger
      class="flex max-w-[220px] min-w-0 items-center gap-1.5 rounded px-1 hover:bg-hover hover:text-body"
      aria-label={t('intel.menu.label')}
      data-footer-lsp={server?.status ?? folder?.kind}
    >
      <span class={cn('size-1.5 shrink-0 rounded-full', dot)}></span>
      <span class="truncate">{label}</span>
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" class="w-48">
      <DropdownMenu.Item onclick={showProblems}>{t('intel.status.problems')}</DropdownMenu.Item>
      {#if server}
        <DropdownMenu.Item onclick={(e) => void clients?.restart(key, e)}>
          {t('intel.restart')}
        </DropdownMenu.Item>
        {#if server.status === 'running'}
          <DropdownMenu.Item onclick={(e) => void clients?.stop(key, e)}>
            {t('intel.stop')}
          </DropdownMenu.Item>
        {/if}
        <DropdownMenu.Item onclick={(e) => void clients?.showOutput(key, e)}>
          {t('intel.output')}
        </DropdownMenu.Item>
      {:else if folder?.kind === 'declined'}
        <DropdownMenu.Item onclick={() => clients?.ask(key)}>{t('intel.menu.start')}</DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
