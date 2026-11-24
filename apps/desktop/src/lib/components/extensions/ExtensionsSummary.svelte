<script lang="ts">
  // The Session popover's Extensions section (W3-02a, extending W2-07a's popover): the MCP
  // servers with their status, and counts of plugins and skills with the problems. While
  // the popover is open it is an Extensions view (D1): it asks Claude Code for the servers'
  // status on open and while one is pending, like the tab. "Open Extensions" opens the tab.
  import { problemCount, serverRows, serverTone, statusKey } from '$lib/extensions/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import { trackMcpReads } from './mcpReads.svelte';

  let { session, open }: { session: LiveSession | undefined; open: boolean } = $props();
  const t = i18n.t;
  trackMcpReads(() => ({ session, open }));

  let part = $derived(session?.parts.extensions ?? null);
  let rows = $derived(part ? serverRows(session?.init?.mcpServers ?? [], part) : []);
  let loaded = $derived(part?.loaded ?? null);
  let problems = $derived(problemCount(rows, loaded));
  const DOT: Readonly<Record<string, string>> = {
    ok: 'bg-state-done',
    pending: 'bg-muted-foreground',
    attention: 'bg-state-attention',
    error: 'bg-state-error',
    off: 'bg-faint',
  };

  function openTab(): void {
    ui.panelTab = 'extensions';
    ui.panelOpen = true;
  }
</script>

<section aria-labelledby="session-servers" data-session-extensions>
  <h3 id="session-servers" class="eyebrow mb-1 text-faint">{t('chat.session.servers')}</h3>
  {#if rows.length === 0}
    <p class="text-[12.5px] text-muted-foreground">{t('chat.session.noServers')}</p>
  {:else}
    <ul class="flex flex-col gap-1">
      {#each rows as server (server.name)}
        {@const key = statusKey(server.status)}
        <li class="flex items-center gap-2 text-[12.5px]" data-server={server.name}>
          <span
            class={cn('size-1.5 shrink-0 rounded-full', DOT[serverTone(server.status)])}
            aria-hidden="true"
          ></span>
          <span class="min-w-0 flex-1 truncate text-foreground">{server.name}</span>
          <span class="shrink-0 text-muted-foreground">{key ? t(key) : server.status}</span>
        </li>
      {/each}
    </ul>
  {/if}
  {#if loaded}
    <p class="mt-1.5 text-[12px] text-muted-foreground" data-extensions-counts>
      {t('extensions.summary.counts', {
        servers: rows.length,
        plugins: loaded.plugins.length,
        skills: loaded.skills.length,
      })}{#if problems > 0}<span class="ml-1 text-state-attention">
          · {problems === 1
            ? t('extensions.chip.label.one')
            : t('extensions.chip.label', { count: problems })}
        </span>{/if}
    </p>
  {/if}
  <button
    type="button"
    class="mt-1 text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
    data-open-extensions
    onclick={openTab}
  >
    {t('extensions.summary.open')}
  </button>
</section>
