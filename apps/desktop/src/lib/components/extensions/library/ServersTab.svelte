<script lang="ts">
  // MCP servers of the account (W4-06). Opening the tab asks nothing and starts nothing: it
  // shows what open chats already reported. "Check now" (the probe) and `claude mcp list` run
  // only on their own click; the list's text is shown as printed and dropped with the view.
  // Adding, signing in and removing (W4-07) are dialogs that show what will run first.
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '$lib/components/ui/button/index.js';
  import { serverViewOf, type McpServerView } from '$lib/chat/events/extensions';
  import { serverTone, sourceKey, statusKey } from '$lib/extensions/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { isRemote, ownScope, serverActions, type KnownServer } from '$lib/library/mcpModel';
  import type { LibraryScope } from '$lib/library/port';
  import type { ProjectId } from '$lib/runtime/types';
  import { app, library, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import AddDialog from './mcp/AddDialog.svelte';
  import LoginDialog from './mcp/LoginDialog.svelte';
  import RegistryBrowser from './mcp/RegistryBrowser.svelte';
  import RemoveDialog from './mcp/RemoveDialog.svelte';

  let { locked = false }: { locked?: boolean } = $props();
  const t = i18n.t;
  const mcp = library.mcp;
  /** Offered for the project scopes when the view shows the account alone. */
  let openProject = $derived(app.chat(ui.chatId ?? '')?.session.projectId ?? null);
  const clock = (ms: number) =>
    new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  let chats = $derived.by(() => {
    const out: {
      id: string;
      title: string;
      projectId: ProjectId;
      at: number;
      servers: McpServerView[];
    }[] = [];
    for (const [id, live] of sessions.live) {
      const item = app.chat(id);
      const { servers, serversAt } = live.parts.extensions;
      if (!item || item.session.profileId !== library.profileId || !servers || serversAt === null) continue;
      if (library.projectId && item.session.projectId !== library.projectId) continue;
      const { title, projectId } = item.session;
      out.push({ id, title, projectId, at: serversAt, servers });
    }
    return out.sort((a, b) => b.at - a.at);
  });
  let probed = $derived(
    (library.probe?.servers ?? []).map(serverViewOf).filter((s): s is McpServerView => s !== null),
  );
  let added = $derived((library.profileId && mcp.added.get(library.profileId)) || []);
  /** Every server the library knows of, for name clashes. */
  let known = $derived.by(() => {
    const out: KnownServer[] = [...added];
    const take = (servers: McpServerView[], projectId: ProjectId | null) => {
      for (const s of servers) {
        const scope = ownScope(s);
        if (scope) out.push({ name: s.name, scope, projectId: scope === 'user' ? null : projectId });
      }
    };
    for (const chat of chats) take(chat.servers, chat.projectId);
    take(probed, library.projectId);
    return out;
  });
  const remove = (s: McpServerView, scope: LibraryScope, projectId: ProjectId | null) =>
    void mcp.startRemove({ name: s.name, scope, remote: isRemote(s) }, projectId);
  const TONE = {
    ok: 'bg-state-done',
    pending: 'bg-state-attention',
    attention: 'bg-state-attention',
    error: 'bg-state-error',
    off: 'bg-faint',
  } as Readonly<Record<string, string>>;
</script>

{#snippet row(server: McpServerView, projectId: ProjectId | null)}
  {@const status = statusKey(server.status)}
  {@const actions = serverActions(server)}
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
    {#if actions.scope && actions.signIn}
      {@const target = { server: server.name, scope: actions.scope, projectId }}
      <Button
        variant="outline"
        size="sm"
        class="h-6 px-2 text-[12px]"
        onclick={() => mcp.startSignIn(target)}
        data-server-sign-in={server.name}
      >
        {t('mcp.signIn')}
      </Button>
    {/if}
    {#if actions.scope && actions.remove}
      {@const scope = actions.scope}
      <Button
        variant="ghost"
        size="sm"
        class="h-6 px-2 text-[12px]"
        onclick={() => remove(server, scope, projectId)}
        data-server-remove={server.name}
      >
        {t('mcp.remove')}
      </Button>
    {/if}
  </li>
{/snippet}

{#snippet rows(servers: McpServerView[], projectId: ProjectId | null)}
  {#if servers.length === 0}
    <p class="py-1 text-[12.5px] text-muted-foreground">{t('library.servers.none')}</p>
  {:else}
    <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {#each servers as server (server.name)}{@render row(server, projectId)}{/each}
    </ul>
  {/if}
{/snippet}

{#if mcp.view === 'browse'}
  <RegistryBrowser {locked} {openProject} />
{:else}
  {#if mcp.available}
    <div class="mb-3 flex items-center gap-2">
      {#if !locked}
        <Button
          variant="outline"
          size="sm"
          onclick={() => mcp.startAdd(null, openProject)}
          data-mcp-add-by-hand
        >
          {t('mcp.addByHand')}
        </Button>
      {/if}
      <Button variant="outline" size="sm" onclick={() => void mcp.browse()} data-mcp-browse-open>
        {t('mcp.browse')}
      </Button>
    </div>
  {/if}
  {#if added.length > 0}
    <section class="mb-4" data-servers-added>
      <h3 class="mb-1 text-[12px] font-medium text-muted-foreground">{t('mcp.addedHere')}</h3>
      <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {#each added as s (`${s.name} ${s.scope} ${s.projectId ?? ''}`)}
          <li class="flex items-center gap-2 py-1 pr-2 pl-3 text-[12.5px]" data-added-row={s.name}>
            <span class="truncate font-medium text-foreground">{s.name}</span>
            <span class="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">
              {[t(`library.scope.${s.scope}`), (s.projectId && app.project(s.projectId)?.name) || '']
                .filter(Boolean)
                .join(' · ')}
            </span>
            {#if s.remote}
              <Button
                variant="outline"
                size="sm"
                class="h-6 px-2 text-[12px]"
                onclick={() => mcp.startSignIn({ server: s.name, scope: s.scope, projectId: s.projectId })}
                data-added-sign-in={s.name}
              >
                {t('mcp.signIn')}
              </Button>
            {/if}
            <Button
              variant="ghost"
              size="sm"
              class="h-6 px-2 text-[12px]"
              onclick={() => void mcp.startRemove(s, s.projectId)}
              data-added-remove={s.name}
            >
              {t('mcp.remove')}
            </Button>
          </li>
        {/each}
      </ul>
      <p class="mt-1 text-[11.5px] text-faint">{t('mcp.addedHereNote')}</p>
    </section>
  {/if}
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
      <div class="mb-2">{@render rows(chat.servers, chat.projectId)}</div>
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
      {@render rows(probed, library.projectId)}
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
          {t('library.servers.listed', { time: clock(library.mcpText.asOf) })} · {t(
            'library.servers.listNote',
          )}
        </span>
        <button
          type="button"
          class="shrink-0 hover:text-foreground"
          onclick={() => void mcp.startRemove(null, library.projectId)}
          data-mcp-remove-by-name
        >
          {t('mcp.removeByName')}
        </button>
        <button type="button" class="shrink-0 hover:text-foreground" onclick={() => (library.mcpText = null)}>
          {t('library.servers.hide')}
        </button>
      </p>
      <pre
        class="max-h-56 overflow-auto rounded-lg border border-border bg-code px-3 py-2 font-mono text-[11.5px] leading-4.5 whitespace-pre-wrap text-body select-text"
        data-mcp-text>{library.mcpText.text}</pre>
    {/if}
  </section>
{/if}

<AddDialog {known} />
<RemoveDialog />
<LoginDialog />
