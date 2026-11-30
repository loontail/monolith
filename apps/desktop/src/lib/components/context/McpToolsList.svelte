<script lang="ts">
  // The MCP tools page's lists: by server, what its tools in the context take, each tool under it;
  // the deferred tools, which no request holds until Claude looks one up; and the servers that add
  // nothing (off, failed, signed out), each opening its detail in Loaded.
  import { CardList, ItemRow, type MarkState } from '$lib/components/ui';
  import type { ContextReport } from '$lib/chat/events';
  import { share } from '$lib/context/format';
  import type { ServerItem } from '$lib/context/model';
  import { counted, mcpByServer, type ServerTools } from '$lib/context/pages';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    report: ContextReport | null;
    servers: readonly ServerItem[];
    onreveal: (item: string) => void;
  }

  let { report, servers, onreveal }: Props = $props();
  const t = i18n.t;

  let byServer = $derived(mcpByServer(report));
  let inContext = $derived(byServer.filter((s) => s.tools.length > 0));
  let deferred = $derived(byServer.filter((s) => s.deferred.length > 0));
  let named = $derived(new Set(inContext.map((s) => s.server)));
  let outside = $derived(
    servers.filter((s) => !named.has(s.server) && s.state !== 'connected' && s.state !== 'pending'),
  );
  const item = (server: string): ServerItem | undefined => servers.find((s) => s.server === server);
  const mark = (server: string): MarkState => item(server)?.mark ?? 'none';
</script>

{#snippet head(s: ServerTools, value: string)}
  {@const own = item(s.server)}
  <ItemRow
    size="compact"
    mark={mark(s.server)}
    title={own?.name ?? s.server}
    source={own?.source ?? undefined}
    {value}
    data-server={s.server}
  />
{/snippet}
{#snippet kid(name: string, value: string)}
  <div
    data-attached
    class="flex h-8 min-w-0 items-center gap-2.5 pr-[13px] pl-10 text-row text-nav last:h-[38px] last:pb-1.5"
    data-mcp-tool={name}
  >
    <span class="min-w-0 flex-1 truncate">{name}</span>
    <span class="min-w-10 shrink-0 text-right text-muted tabular-nums">{value}</span>
  </div>
{/snippet}

{#if inContext.length > 0}
  <CardList label={t('ctx.mcp.byServer')} hint={t('ctx.page.tokens')} data-group="servers">
    {#each inContext as s (s.server)}
      {@render head(s, share(s.tokens))}
      {#each s.tools as tool (tool.name)}{@render kid(tool.name, share(tool.tokens))}{/each}
    {/each}
  </CardList>
{/if}

{#if deferred.length > 0}
  <CardList label={t('ctx.mcp.deferred')} data-group="deferred">
    {#snippet note()}
      <p class="-mt-1 px-0.5 text-label text-muted">{t('ctx.mcp.deferredNote')}</p>
    {/snippet}
    {#each deferred as s (s.server)}
      {@render head(s, counted(s.deferred.length, 'ctx.tools.count.one', 'ctx.tools.count.many', t))}
      {#each s.deferred as tool (tool.name)}{@render kid(tool.name, share(tool.tokens))}{/each}
    {/each}
  </CardList>
{/if}

{#if outside.length > 0}
  <CardList label={t('ctx.mcp.outside')} data-group="outside">
    {#each outside as s (s.key)}
      <ItemRow
        size="compact"
        mark={s.mark}
        title={s.name}
        source={s.source ?? undefined}
        status={s.status ?? undefined}
        chevron="right"
        onclick={() => onreveal(s.key)}
        data-item={s.key}
      />
    {/each}
  </CardList>
{/if}
