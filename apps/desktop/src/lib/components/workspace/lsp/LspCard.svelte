<script lang="ts">
  // The language server's card above a file's editor (W4-10):
  // - the first-start confirmation (L16): what runs (program, arguments, source, version), in
  //   which folder, and a warning when the program is the repository's own (C10). Nothing
  //   starts before the Start click; Not now keeps it off for this run;
  // - the server stopped (after its one automatic restart) or could not start: Restart and
  //   Output;
  // - the folder is not trusted: no server starts there (closable for this run).
  import AlertTriangle from '@lucide/svelte/icons/triangle-alert';
  import Braces from '@lucide/svelte/icons/braces';
  import Info from '@lucide/svelte/icons/info';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { lspClients } from '$lib/workspace/lsp/clients.svelte';
  import type { FileDoc } from '$lib/workspace/store.svelte';

  let { doc }: { doc: FileDoc } = $props();
  const t = i18n.t;

  let key = $derived(lspClients.entryKeyOf(doc.key));
  let folder = $derived(lspClients.stateOf(doc.key));
  /** Untrusted notes closed in this run, per folder entry. */
  const closed = $state<Record<string, boolean>>({});

  function sourceText(p: { launch: { source: string; version: string | null } }): string {
    if (p.launch.source === 'managed')
      return t('intel.confirm.source.managed', { version: p.launch.version ?? '' });
    if (p.launch.source === 'installed') return t('intel.confirm.source.installed');
    return t('intel.confirm.source.custom');
  }

  const quote = (a: string) => (/[\s"]/u.test(a) ? `"${a.replaceAll('"', '\\"')}"` : a);
</script>

{#if key && folder}
  {#if folder.kind === 'confirm'}
    {@const p = folder.preview}
    <div
      class="flex shrink-0 flex-col gap-2 border-b border-border bg-card px-4 py-3 text-[12.5px] text-body"
      role="region"
      aria-label={t('intel.menu.label')}
      data-lsp-confirm
    >
      <div class="flex items-center gap-2">
        <Braces class="size-4 shrink-0 text-muted-foreground" />
        <span class="font-medium text-foreground">{t('intel.confirm.title', { name: p.launch.name })}</span>
      </div>
      <p class="text-muted-foreground">{t('intel.confirm.body', { folder: p.folder })}</p>
      {#if p.projectLocal}
        <p class="flex items-start gap-1.5 text-[var(--state-attention)]" data-lsp-local>
          <AlertTriangle class="mt-0.5 size-3.5 shrink-0" />
          {t('intel.confirm.local')}
        </p>
      {/if}
      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
        <dt class="text-faint">{t('intel.confirm.program')}</dt>
        <dd class="min-w-0 font-mono break-all text-body" data-lsp-program>
          {[p.launch.program, ...p.launch.args].map(quote).join(' ')}
        </dd>
        <dt class="text-faint"></dt>
        <dd class="text-muted-foreground">{sourceText(p)}</dd>
      </dl>
      <div class="flex gap-2">
        <Button size="sm" onclick={(e) => void lspClients.confirm(key, e)} data-lsp-start>
          {t('intel.confirm.start')}
        </Button>
        <Button size="sm" variant="ghost" onclick={() => lspClients.decline(key)}>
          {t('intel.confirm.notNow')}
        </Button>
      </div>
    </div>
  {:else if folder.kind === 'declined'}
    <div
      class="flex h-8 shrink-0 items-center gap-2 border-b border-border px-4 text-[12px] text-muted-foreground"
    >
      <Braces class="size-3.5 shrink-0" />
      <span class="truncate">{t('intel.declined', { name: folder.preview.launch.name })}</span>
      <Button size="sm" variant="ghost" class="h-6 px-2" onclick={() => lspClients.ask(key)}>
        {t('intel.declined.start')}
      </Button>
    </div>
  {:else if folder.kind === 'untrusted' && !closed[key]}
    <div
      class="flex min-h-8 shrink-0 items-center gap-2 border-b border-border px-4 py-1 text-[12px] text-muted-foreground"
      role="status"
      data-lsp-untrusted
    >
      <Info class="size-3.5 shrink-0" />
      <span class="min-w-0 flex-1">{t('intel.untrusted')}</span>
      <button
        type="button"
        class="rounded p-0.5 text-faint hover:bg-hover hover:text-body"
        aria-label={t('lsp.prompt.close')}
        onclick={() => (closed[key] = true)}
      >
        <X class="size-3.5" />
      </button>
    </div>
  {:else if folder.kind === 'server' && (folder.server.status === 'crashed' || folder.server.status === 'failed')}
    {@const s = folder.server}
    <div
      class="flex min-h-9 shrink-0 items-center gap-2 border-b border-border bg-[rgb(245_165_36/0.08)] px-4 py-1 text-[12.5px] text-body"
      role="alert"
      data-lsp-crashed
    >
      <AlertTriangle class="size-3.5 shrink-0 text-[var(--state-attention)]" />
      <span class="min-w-0 flex-1 truncate" title={s.error ?? ''}>
        {t(s.status === 'crashed' ? 'intel.crashed' : 'intel.failed', {
          name: s.name,
          reason: s.error ?? '',
        })}
      </span>
      <Button size="sm" variant="secondary" class="h-6 px-2" onclick={(e) => void lspClients.restart(key, e)}>
        {t('intel.restart')}
      </Button>
      <Button size="sm" variant="ghost" class="h-6 px-2" onclick={(e) => void lspClients.showOutput(key, e)}>
        {t('intel.output')}
      </Button>
    </div>
  {/if}
{/if}
