<script lang="ts">
  // One MCP server of the Extensions tab (W3-02a): its status, source, tool count and use
  // count, the error, and the actions a click may take (Sign in, Reconnect, Turn off / on,
  // Open account settings). Details list the tools with their marks and what the server runs
  // as names only: env and header values are never shown or kept (C2). Every action is a
  // click; nothing here acts on its own (C4). W3-02b: Turn off / on is the server's switch for
  // this chat (its next starts; live too while MCP_TOGGLE_LIVE), and a server the chat turned
  // off reads "Off in this chat" whatever Claude Code reports.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Lock from '@lucide/svelte/icons/lock';
  import Power from '@lucide/svelte/icons/power';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import {
    CONNECTOR_SETTINGS_URL,
    MCP_TOGGLE_LIVE,
    rowActions,
    policyLocked,
    serverTone,
    sourceKey,
    statusKey,
    type PolicyMarks,
    type ServerRow,
  } from '$lib/extensions/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';

  let {
    session,
    row,
    uses,
    marks,
    onAnswer,
    isNew = false,
  }: {
    session: LiveSession;
    row: ServerRow;
    uses: number;
    marks: PolicyMarks;
    /** A click's answer (the open view's next read follows it). */
    onAnswer: (answer: import('$lib/runtime').McpRead | null) => void;
    /** Appeared while this chat ran (rule 11). */
    isNew?: boolean;
  } = $props();
  const t = i18n.t;
  let open = $state(false);

  let part = $derived(session.parts.extensions);
  let tone = $derived(row.offInChat ? 'off' : serverTone(row.status));
  let toggleHint = $derived(
    MCP_TOGGLE_LIVE ? t('extensions.action.toggleHintChat') : t('extensions.action.toggleHintNext'),
  );
  let actions = $derived(rowActions(row, marks, session.running));
  let locked = $derived(policyLocked(row, marks));
  let busy = $derived(part.busy.has(row.name));
  let error = $derived(part.errors.get(row.name) ?? null);
  let tools = $derived(row.view?.tools ?? []);
  let source = $derived(sourceKey(row.source));
  let status = $derived(statusKey(row.status));

  const DOT: Readonly<Record<string, string>> = {
    ok: 'bg-state-done',
    pending: 'bg-muted-foreground',
    attention: 'bg-state-attention',
    error: 'bg-state-error',
    off: 'bg-faint',
  };

  async function toggle(enabled: boolean): Promise<void> {
    onAnswer(await sessions.extensions.toggle(session, row.name, enabled));
  }

  async function reconnect(): Promise<void> {
    onAnswer(await sessions.extensions.reconnect(session, row.name));
  }

  function program(): string | null {
    const v = row.view;
    if (!v?.program) return null;
    const n = v.argCount ?? 0;
    if (n === 0) return t('extensions.program.none', { program: v.program });
    return n === 1
      ? t('extensions.program.one', { program: v.program })
      : t('extensions.program', { program: v.program, count: n });
  }
</script>

{#snippet action(label: string, icon: typeof Power, run: () => void, data: string, title?: string)}
  {@const Icon = icon}
  <button
    type="button"
    class="flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[11.5px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-50"
    disabled={busy}
    {title}
    data-server-action={data}
    onclick={run}
  >
    <Icon class="size-3" />{label}
  </button>
{/snippet}

<li
  class="py-2"
  data-server={row.name}
  data-status={row.status}
  data-off-in-chat={row.offInChat ? '' : undefined}
>
  <div class="flex items-start gap-2">
    <span
      class={cn('mt-1.5 size-1.5 shrink-0 rounded-full', DOT[tone], tone === 'pending' && 'animate-pulse')}
      aria-hidden="true"
    ></span>
    <div class="min-w-0 flex-1">
      <div class="flex min-w-0 items-baseline gap-2">
        <span class="min-w-0 truncate text-[13px] text-foreground" title={row.name}>{row.name}</span>
        <span
          class={cn(
            'shrink-0 text-[12px]',
            tone === 'error'
              ? 'text-state-error'
              : tone === 'attention'
                ? 'text-state-attention'
                : 'text-muted-foreground',
          )}
          data-server-status
        >
          {row.offInChat ? t('extensions.offInChat') : status ? t(status) : row.status}
        </span>
        {#if isNew}<span
            class="shrink-0 rounded border border-state-attention/40 px-1 text-[10.5px] text-state-attention"
            title={t('extensions.new.title')}
            data-new
          >
            {t('extensions.new')}
          </span>{/if}
      </div>
      <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-faint">
        {#if source}<span class="rounded border border-border px-1 text-muted-foreground" data-server-source>
            {t(source)}
          </span>{/if}
        {#if locked}<span class="flex items-center gap-1" data-server-locked>
            <Lock class="size-3" />{t('extensions.policy.locked')}
          </span>{/if}
        {#if row.view && (tools.length > 0 || row.status === 'connected')}
          <span>
            {tools.length === 1 ? t('extensions.tools.one') : t('extensions.tools', { count: tools.length })}
          </span>
        {/if}
        {#if uses > 0}<span data-server-uses>{t('extensions.used', { count: uses })}</span>{/if}
      </div>
      {#if row.view?.error}
        <p class="mt-1 text-[12px] leading-4 break-words text-state-error select-text" data-server-error>
          {row.view.error}
        </p>
      {/if}
      {#if error}
        <p class="mt-1 text-[12px] leading-4 text-state-error" role="alert">
          {t('extensions.action.failed', { message: error.message || error.code || error.kind })}
        </p>
      {/if}
      {#if actions.signIn || actions.connectorSettings || actions.reconnect || actions.turnOff || actions.turnOn}
        <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
          {#if busy}<LoaderCircle class="size-3.5 animate-spin text-muted-foreground" />{/if}
          {#if actions.signIn}
            {@render action(
              t('extensions.action.signIn'),
              KeyRound,
              () => void sessions.extensions.signIn(session, row.name),
              'signIn',
            )}
          {/if}
          {#if actions.connectorSettings}
            {@render action(
              t('extensions.action.connectorSettings'),
              ExternalLink,
              () => void links.request(CONNECTOR_SETTINGS_URL),
              'connectorSettings',
              t('extensions.action.connectorHint'),
            )}
          {/if}
          {#if actions.reconnect}
            {@render action(t('extensions.action.reconnect'), RefreshCw, () => void reconnect(), 'reconnect')}
          {/if}
          {#if actions.turnOff}
            {@render action(
              t('extensions.action.turnOff'),
              Power,
              () => void toggle(false),
              'turnOff',
              toggleHint,
            )}
          {/if}
          {#if actions.turnOn}
            {@render action(
              t('extensions.action.turnOn'),
              Power,
              () => void toggle(true),
              'turnOn',
              toggleHint,
            )}
          {/if}
        </div>
      {/if}
      {#if row.view}
        <button
          type="button"
          class="mt-1 flex items-center gap-0.5 text-[11.5px] text-muted-foreground hover:text-foreground"
          aria-expanded={open}
          data-server-details-toggle
          onclick={() => (open = !open)}
        >
          <ChevronRight class={cn('size-3 transition-transform', open && 'rotate-90')} />
          {open ? t('extensions.hide') : t('extensions.details')}
        </button>
        {#if open}
          {@const v = row.view}
          <div
            class="mt-1 flex flex-col gap-1 rounded-md border border-border px-2.5 py-2 text-[11.5px] text-body"
            data-server-details
          >
            {#if v.serverInfo?.version}
              <p>
                {t('extensions.version', {
                  version: `${v.serverInfo.name ?? row.name} ${v.serverInfo.version}`,
                })}
              </p>
            {/if}
            {#if program()}<p class="font-mono">{program()}</p>{/if}
            {#if v.origin}<p class="font-mono">{v.origin}</p>{/if}
            {#if v.envNames.length > 0}<p>
                {t('extensions.envNames', { names: v.envNames.join(', ') })}
              </p>{/if}
            {#if v.headerNames.length > 0}<p>
                {t('extensions.headerNames', { names: v.headerNames.join(', ') })}
              </p>{/if}
            {#if v.hasHeadersHelper}<p>{t('extensions.headersHelper')}</p>{/if}
            {#if v.envNames.length > 0 || v.headerNames.length > 0}
              <p class="text-faint">{t('extensions.valuesHidden')}</p>
            {/if}
            {#if tools.length === 0}
              <p class="text-faint">{t('extensions.tools.none')}</p>
            {:else}
              <ul class="mt-0.5 flex flex-col gap-0.5" data-server-tools>
                {#each tools as tool (tool.qualified)}
                  <li class="flex flex-wrap items-baseline gap-x-1.5" title={tool.qualified}>
                    <span class="font-mono text-foreground">{tool.name}</span>
                    {#if tool.readOnly}<span class="text-faint">{t('extensions.tool.readOnly')}</span>{/if}
                    {#if tool.destructive}<span class="text-state-attention">
                        {t('extensions.tool.destructive')}
                      </span>{/if}
                    {#if tool.openWorld}<span class="text-faint">{t('extensions.tool.openWorld')}</span>{/if}
                    {#if tool.hasUi}<span class="text-faint">{t('extensions.tool.hasUi')}</span>{/if}
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  </div>
</li>
