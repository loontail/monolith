<script lang="ts">
  // The panel's Extensions tab (W3-02a; ux-audit P1-2; docs/design/extensions.md): what this
  // chat loaded, from init and Claude Code's own reports. MCP servers with status, source,
  // tool and use counts; plugins with load errors (Dardanus's bridge last, without a switch,
  // only when the chat loaded it); skills by source with tokens and "N not listed" once a
  // Usage view read them; agents; the output style; the organization's policy marks (C8).
  //
  // While the tab is open and on screen it is an Extensions view (D1, ADR 0009): it asks
  // Claude Code for the servers' status when it opens, then at 2, 5 and 15 s while a server
  // is pending. Every action is a click.
  import Blocks from '@lucide/svelte/icons/blocks';
  import Info from '@lucide/svelte/icons/info';
  import Lock from '@lucide/svelte/icons/lock';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Snippet } from 'svelte';
  import { formatTokens } from '$lib/chat/format';
  import { formatWhen } from '$lib/chat/usage';
  import PanelEmpty from '$lib/components/chat/panel/PanelEmpty.svelte';
  import type { PanelTabProps } from '$lib/components/chat/panel/tabs';
  import {
    marksOf,
    mcpUses,
    namedUses,
    notListed,
    pluginRows,
    serverRows,
    skillGroups,
    type SkillSource,
  } from '$lib/extensions/model';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, policy, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import McpSignInDialog from './McpSignInDialog.svelte';
  import { trackMcpReads } from './mcpReads.svelte';
  import ServerRow from './ServerRow.svelte';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  // Mounted with the panel whatever tab shows: open only while it is the shown tab.
  let open = $derived(ui.panelOpen && ui.panelTab === 'extensions' && !!session && ui.chatId === session.id);
  const reads = trackMcpReads(() => ({ session, open }));

  let chat = $derived(session ? app.chat(session.id) : undefined);
  let profileId = $derived(chat?.session.profileId ?? null);
  let projectId = $derived(chat?.session.projectId ?? null);
  $effect(() => {
    if (open) void policy.ensure(profileId, projectId);
  });
  let marks = $derived(marksOf(policy.view(profileId, projectId) ?? policy.view(profileId)));

  let part = $derived(session?.parts.extensions ?? null);
  let rows = $derived(part ? serverRows(session?.init?.mcpServers ?? [], part) : []);
  let items = $derived(session?.timeline.items ?? []);
  let uses = $derived(mcpUses(items, rows));
  let named = $derived(namedUses(items));
  let loaded = $derived(part?.loaded ?? null);
  let plugins = $derived(pluginRows(loaded));
  let report = $derived(session?.timeline.contextReport?.report ?? null);
  let skills = $derived(skillGroups(loaded?.skills ?? [], report));
  let hidden = $derived(notListed(report));
  let catalog = $derived(part?.catalog ?? null);
  let agents = $derived.by(() => {
    const names = new Set([...(catalog?.agents.map((a) => a.name) ?? []), ...(loaded?.agents ?? [])]);
    return [...names].map((name) => ({
      name,
      model: catalog?.agents.find((a) => a.name === name)?.model ?? null,
    }));
  });
  let style = $derived(loaded?.outputStyle ?? catalog?.outputStyle ?? null);
  let now = $state(Date.now());
  $effect(() => {
    if (open && part?.serversAt) now = Date.now();
  });

  const SKILL_SOURCE: Readonly<Record<SkillSource, MessageKey>> = {
    project: 'extensions.skills.source.project',
    user: 'extensions.skills.source.user',
    plugin: 'extensions.skills.source.plugin',
    account: 'extensions.skills.source.account',
    other: 'extensions.skills.source.other',
  };
</script>

{#snippet group(title: string, aside: string | null, body: Snippet, data: string)}
  <section class="mb-4" data-extensions-group={data}>
    <h3 class="eyebrow mb-1 flex items-baseline gap-2 text-faint">
      {title}
      {#if aside}<span class="font-normal tracking-normal normal-case">{aside}</span>{/if}
    </h3>
    {@render body()}
  </section>
{/snippet}

{#snippet note(text: string, icon: typeof Info, tone: 'muted' | 'policy' = 'muted')}
  {@const Icon = icon}
  <p
    class={cn(
      'mb-1.5 flex items-start gap-1.5 text-[11.5px] leading-4',
      tone === 'policy' ? 'text-state-attention' : 'text-faint',
    )}
    data-extensions-note={tone}
  >
    <Icon class="mt-px size-3 shrink-0" aria-hidden="true" />{text}
  </p>
{/snippet}

{#if !session || !part || (!loaded && rows.length === 0 && !catalog)}
  <PanelEmpty icon={Blocks} text={t('extensions.empty')} />
{:else}
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5" data-extensions-tab>
    {#if !session.running}
      {@render note(t('extensions.notRunning'), Info)}
    {/if}

    {#snippet servers()}
      {#if marks.mcpRestricted}{@render note(t('extensions.policy.mcpRestricted'), Lock, 'policy')}{/if}
      {#if rows.length === 0}
        <p class="text-[12.5px] text-muted-foreground">{t('extensions.servers.none')}</p>
      {:else}
        {#if part && part.servers === null && session.running}
          {@render note(t('extensions.fromInit'), Info)}
        {/if}
        <ul class="flex flex-col divide-y divide-border" data-servers>
          {#each rows as row (row.name)}
            <ServerRow
              {session}
              {row}
              {marks}
              uses={uses.get(row.name) ?? 0}
              onAnswer={(a) => reads.after(a)}
            />
          {/each}
        </ul>
      {/if}
    {/snippet}
    {@render group(
      t('extensions.servers'),
      part.serversAt ? t('extensions.asOf', { time: formatWhen(part.serversAt, now) }) : null,
      servers,
      'servers',
    )}

    {#snippet pluginList()}
      {#if marks.extensionsReadOnly}{@render note(t('extensions.policy.readOnly'), Lock, 'policy')}{/if}
      {#if plugins.length === 0}
        <p class="text-[12.5px] text-muted-foreground">{t('extensions.plugins.none')}</p>
      {:else}
        <ul class="flex flex-col gap-1.5" data-plugins>
          {#each plugins as p (p.name)}
            <li class="text-[12.5px]" data-plugin={p.name} data-own={p.own ? '' : undefined}>
              <div class="flex items-baseline gap-2">
                <span
                  class={cn('min-w-0 flex-1 truncate', p.loaded ? 'text-body' : 'text-state-error')}
                  title={p.path ?? p.name}
                >
                  {p.own ? t('extensions.plugin.bridge') : p.name}
                </span>
                {#if !p.loaded}<span class="shrink-0 text-[12px] text-state-error">
                    {t('extensions.plugin.failed')}
                  </span>{/if}
              </div>
              {#if p.own}
                <p class="text-[11.5px] leading-4 text-faint">{t('extensions.plugin.bridgeHint')}</p>
              {/if}
              {#each p.errors as e, i (i)}
                <p
                  class="mt-0.5 flex items-start gap-1 text-[11.5px] leading-4 break-words text-state-error select-text"
                  data-plugin-error
                >
                  <TriangleAlert class="mt-px size-3 shrink-0" aria-hidden="true" />{e.message ??
                    e.type ??
                    ''}
                </p>
              {/each}
            </li>
          {/each}
        </ul>
      {/if}
    {/snippet}
    {@render group(
      t('extensions.plugins'),
      plugins.length > 0 ? String(plugins.length) : null,
      pluginList,
      'plugins',
    )}

    {#snippet skillList()}
      {#if skills.length === 0}
        <p class="text-[12.5px] text-muted-foreground">{t('extensions.skills.none')}</p>
      {:else}
        {#each skills as g (g.source)}
          <p class="mt-1 text-[11.5px] text-muted-foreground" data-skill-group={g.source}>
            {t(SKILL_SOURCE[g.source])}
          </p>
          <ul class="flex flex-col">
            {#each g.skills as s (s.name)}
              <li class="flex items-baseline gap-3 py-0.5 text-[12.5px]" data-skill={s.name}>
                <span class="min-w-0 flex-1 truncate text-body">
                  {s.name}{#if (named.skills.get(s.name) ?? 0) > 0}<span class="ml-1.5 text-faint">
                      {t('extensions.used', { count: named.skills.get(s.name) ?? 0 })}
                    </span>{/if}
                </span>
                {#if s.tokens !== null}<span class="font-mono text-muted-foreground tabular-nums">
                    {formatTokens(s.tokens)}
                  </span>{/if}
              </li>
            {/each}
          </ul>
        {/each}
        {#if hidden !== null}
          <p class="mt-1 text-[11.5px] text-state-attention" data-skills-not-listed>
            {t('extensions.skills.notListed', { count: hidden })}
          </p>
        {/if}
      {/if}
    {/snippet}
    {@render group(
      t('extensions.skills'),
      loaded && loaded.skills.length > 0 ? String(loaded.skills.length) : null,
      skillList,
      'skills',
    )}

    {#snippet agentList()}
      {#if agents.length === 0}
        <p class="text-[12.5px] text-muted-foreground">{t('extensions.agents.none')}</p>
      {:else}
        <ul class="flex flex-col">
          {#each agents as a (a.name)}
            <li class="flex items-baseline gap-3 py-0.5 text-[12.5px]" data-agent={a.name}>
              <span class="min-w-0 flex-1 truncate text-body">
                {a.name}{#if (named.agents.get(a.name) ?? 0) > 0}<span class="ml-1.5 text-faint">
                    {t('extensions.used', { count: named.agents.get(a.name) ?? 0 })}
                  </span>{/if}
              </span>
              {#if a.model}<span class="text-[11.5px] text-muted-foreground">{a.model}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/snippet}
    {@render group(
      t('extensions.agents'),
      agents.length > 0 ? String(agents.length) : null,
      agentList,
      'agents',
    )}

    {#snippet styleLine()}
      <p class="text-[12.5px] text-body" data-output-style>
        {!style || style === 'default' ? t('extensions.outputStyle.default') : style}
        {#if (catalog?.outputStyles.length ?? 0) > 1}
          <span class="ml-1.5 text-faint">
            {t('extensions.outputStyle.available', { count: catalog?.outputStyles.length ?? 0 })}
          </span>
        {/if}
      </p>
    {/snippet}
    {@render group(t('extensions.outputStyle'), null, styleLine, 'outputStyle')}
  </div>
  {#if part.signIn}
    <McpSignInDialog {session} {reads} />
  {/if}
{/if}
