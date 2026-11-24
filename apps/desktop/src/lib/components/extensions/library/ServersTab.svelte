<script lang="ts">
  // MCP servers of the account (W4-06). Opening the tab asks nothing and starts nothing: it
  // shows what open chats already reported. "Check now" (the probe) and `claude mcp list` run
  // only on their own click; the list's text is shown as printed and dropped with the view.
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '$lib/components/ui/button/index.js';
  import { serverViewOf, type McpServerView } from '$lib/chat/events/extensions';
  import { serverTone, sourceKey, statusKey } from '$lib/extensions/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, library, sessions } from '$lib/stores';
  import { cn } from '$lib/utils';

  const t = i18n.t;
  const clock = (ms: number) =>
    new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  let chats = $derived.by(() => {
    const out: { id: string; title: string; at: number; servers: McpServerView[] }[] = [];
    for (const [id, live] of sessions.live) {
      const item = app.chat(id);
      const { servers, serversAt } = live.parts.extensions;
      if (!item || item.session.profileId !== library.profileId || !servers || serversAt === null) continue;
      if (library.projectId && item.session.projectId !== library.projectId) continue;
      out.push({ id, title: item.session.title, at: serversAt, servers });
    }
    return out.sort((a, b) => b.at - a.at);
  });
  let probed = $derived(
    (library.probe?.servers ?? []).map(serverViewOf).filter((s): s is McpServerView => s !== null),
  );
  const TONE = {
    ok: 'bg-state-done',
    pending: 'bg-state-attention',
    attention: 'bg-state-attention',
    error: 'bg-state-error',
    off: 'bg-faint',
  } as Readonly<Record<string, string>>;
</script>

{#snippet row(server: McpServerView)}
  {@const status = statusKey(server.status)}
  {@const source = sourceKey(server.source)}
  <li class="flex items-center gap-2 py-1 pr-2 pl-3 text-[12.5px]" data-server-row={server.name}>
    <span class={cn('size-1.5 shrink-0 rounded-full', TONE[serverTone(server.status)] ?? 'bg-faint')}></span>
    <span class="truncate font-medium text-foreground">{server.name}</span>
    <span class="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">
      {[source ? t(source) : server.source, server.program ?? server.origin].filter(Boolean).join(' · ')}
    </span>
    <span class="shrink-0 text-[11.5px] text-muted-foreground">{status ? t(status) : server.status}</span>
    {#if server.tools.length > 0}
      <span class="shrink-0 text-[11px] text-faint">
        {server.tools.length === 1
          ? t('extensions.tools.one')
          : t('extensions.tools', { count: server.tools.length })}
      </span>
    {/if}
  </li>
{/snippet}

{#snippet rows(servers: McpServerView[])}
  {#if servers.length === 0}
    <p class="py-1 text-[12.5px] text-muted-foreground">{t('library.servers.none')}</p>
  {:else}
    <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {#each servers as server (server.name)}{@render row(server)}{/each}
    </ul>
  {/if}
{/snippet}

{#if library.mcpError}
  <p class="mb-2 text-[12.5px] text-state-error" role="alert" data-mcp-error={library.mcpError.code}>
    {library.mcpError.code === 'trustRequired'
      ? t('library.trustRequired')
      : t('library.servers.failed', { message: library.mcpError.message })}
  </p>
{/if}

<section class="mb-4" data-servers-chats>
  <h3 class="mb-1 text-[12px] font-medium text-muted-foreground">{t('library.servers.fromChats')}</h3>
  {#each chats as chat (chat.id)}
    <p class="mb-1 truncate text-[11.5px] text-faint">
      {t('library.servers.chat', { title: chat.title, time: clock(chat.at) })}
    </p>
    <div class="mb-2">{@render rows(chat.servers)}</div>
  {:else}
    <p class="text-[12.5px] leading-5 text-muted-foreground">{t('library.servers.noChats')}</p>
  {/each}
</section>

<section class="mb-4" data-servers-probe>
  <div class="mb-1 flex items-center gap-3">
    <p class="min-w-0 flex-1 text-[12px] leading-4.5 text-muted-foreground">
      {t('library.servers.probeBody')}
    </p>
    <Button
      variant="outline"
      size="sm"
      class="h-6 px-2 text-[12px]"
      disabled={library.mcpBusy !== null}
      onclick={(e) => void library.mcpProbe(e)}
      data-mcp-probe
    >
      {#if library.mcpBusy === 'probe'}
        <LoaderCircle class="size-3.5 animate-spin" />{t('library.servers.probing')}
      {:else}{t('library.servers.probe')}{/if}
    </Button>
  </div>
  {#if library.probe}
    <p class="mb-1 text-[11.5px] text-faint">
      {t('library.servers.probed', { time: clock(library.probe.asOf) })}
      {#if library.probe.pending}{t('library.servers.pending')}{/if}
    </p>
    {@render rows(probed)}
  {/if}
</section>

<section data-servers-list>
  <div class="mb-1 flex items-center gap-3">
    <p class="min-w-0 flex-1 text-[12px] leading-4.5 text-muted-foreground">
      {t('library.servers.listBody')}
    </p>
    <Button
      variant="outline"
      size="sm"
      class="h-6 px-2 text-[12px]"
      disabled={library.mcpBusy !== null}
      onclick={(e) => void library.mcpList(e)}
      data-mcp-list
    >
      {#if library.mcpBusy === 'list'}
        <LoaderCircle class="size-3.5 animate-spin" />{t('library.servers.listing')}
      {:else}{t('library.servers.list')}{/if}
    </Button>
  </div>
  {#if library.mcpText}
    <p class="mb-1 flex items-center gap-2 text-[11.5px] text-faint">
      <span class="min-w-0 flex-1 truncate">
        {t('library.servers.listed', { time: clock(library.mcpText.asOf) })} · {t('library.servers.listNote')}
      </span>
      <button type="button" class="shrink-0 hover:text-foreground" onclick={() => (library.mcpText = null)}>
        {t('library.servers.hide')}
      </button>
    </p>
    <pre
      class="max-h-56 overflow-auto rounded-lg border border-border bg-code px-3 py-2 font-mono text-[11.5px] leading-4.5 whitespace-pre-wrap text-body select-text"
      data-mcp-text>{library.mcpText.text}</pre>
  {/if}
</section>
