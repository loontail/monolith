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
  //
  // W3-02b, per-chat choices: a switch per plugin, MCP server, agent and the account
  // connectors, a state per skill and a pick of the output style, for this chat only (its
  // generated settings; no user or project file changes). Plugins and skills reach the
  // running chat at once (a plugin reload Claude Code holds asks first); the rest apply when
  // the chat starts next, and "Apply now" restarts it. The organization's policy keeps its
  // switches off (C8). Items that appeared while the chat ran carry a "new" mark (rule 11).
  // When the tab opens it reads the account's installed plugins once (`plugin list --json`),
  // so a plugin is turned on only when it is installed.
  import Blocks from '@lucide/svelte/icons/blocks';
  import Info from '@lucide/svelte/icons/info';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Lock from '@lucide/svelte/icons/lock';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Snippet } from 'svelte';
  import { formatTokens } from '$lib/chat/format';
  import { SKILL_STATES, type SkillState } from '$lib/chat/events';
  import { formatWhen } from '$lib/chat/usage';
  import PanelEmpty from '$lib/components/chat/panel/PanelEmpty.svelte';
  import type { PanelTabProps } from '$lib/components/chat/panel/tabs';
  import {
    addedSince,
    agentRows,
    agentsSwitchable,
    choiceCount,
    hiddenSkills,
    isConnector,
    loadedNames,
    marksOf,
    mcpUses,
    namedUses,
    notListed,
    pluginChoiceRows,
    pluginToggle,
    serverRows,
    skillChange,
    skillGroups,
    skillState,
    skillSwitchable,
    styleOptions,
    type SkillSource,
  } from '$lib/extensions/model';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { ReloadWhat } from '$lib/runtime';
  import { app, policy, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ChoiceDialogs from './ChoiceDialogs.svelte';
  import ChoiceSwitch from './ChoiceSwitch.svelte';
  import McpSignInDialog from './McpSignInDialog.svelte';
  import McpToggleDialog from './McpToggleDialog.svelte';
  import { processReady, trackMcpReads } from './mcpReads.svelte';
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

  // The account's installed plugins: read once each time the tab opens (W3-02b).
  let readFor: string | null = null;
  $effect(() => {
    const id = open && session ? session.id : null;
    if (id && readFor !== id && session) {
      readFor = id;
      void sessions.extensions.loadInstalled(session);
    } else if (!id) readFor = null;
  });

  let part = $derived(session?.parts.extensions ?? null);
  let choices = $derived(part?.choices ?? null);
  let rows = $derived(part && choices ? serverRows(session?.init?.mcpServers ?? [], part, choices) : []);
  let items = $derived(session?.timeline.items ?? []);
  let uses = $derived(mcpUses(items, rows));
  let named = $derived(namedUses(items));
  let loaded = $derived(part?.loaded ?? null);
  let plugins = $derived(choices ? pluginChoiceRows(loaded, part?.installed ?? null, choices, marks) : []);
  let report = $derived(session?.timeline.contextReport?.report ?? null);
  let listedSkills = $derived(loaded?.skills ?? []);
  let skills = $derived(
    skillGroups([...listedSkills, ...(choices ? hiddenSkills(listedSkills, choices) : [])], report),
  );
  let hidden = $derived(notListed(report));
  let catalog = $derived(part?.catalog ?? null);
  let agents = $derived.by(() => {
    const names = [...new Set([...(catalog?.agents.map((a) => a.name) ?? []), ...(loaded?.agents ?? [])])];
    return (choices ? agentRows(names, choices) : names.map((name) => ({ name, off: false }))).map((a) => ({
      ...a,
      model: catalog?.agents.find((c) => c.name === a.name)?.model ?? null,
    }));
  });
  let style = $derived(loaded?.outputStyle ?? catalog?.outputStyle ?? null);
  let styles = $derived(styleOptions(catalog?.outputStyles ?? [], style, choices?.outputStyle ?? null));
  let connectors = $derived(
    rows.filter((r) => isConnector({ source: r.source, transport: r.view?.transport ?? null })),
  );
  let added = $derived(
    choices
      ? addedSince(part?.baseline ?? null, loadedNames(loaded, session?.init?.mcpServers ?? []), choices)
      : new Set<string>(),
  );
  let running = $derived(processReady(session));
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
  const STATE_KEY: Readonly<Record<SkillState, MessageKey>> = {
    on: 'extensions.skill.state.on',
    'name-only': 'extensions.skill.state.name-only',
    'user-invocable-only': 'extensions.skill.state.user-invocable-only',
    off: 'extensions.skill.state.off',
  };

  function choose(change: Parameters<typeof sessions.extensions.choose>[1]): void {
    if (session) void sessions.extensions.choose(session, change);
  }

  function reload(what: ReloadWhat): void {
    if (session) void sessions.extensions.reload(session, what);
  }

  const busy = (key: string): boolean => part?.choosing.has(key) ?? false;
</script>

{#snippet group(title: string, aside: string | null, body: Snippet, data: string, tools?: Snippet)}
  <section class="mb-4" data-extensions-group={data}>
    <h3 class="eyebrow mb-1 flex items-baseline gap-2 text-faint">
      {title}
      {#if aside}<span class="font-normal tracking-normal normal-case">{aside}</span>{/if}
      {#if tools}<span class="ml-auto flex items-center gap-1 font-normal tracking-normal normal-case">
          {@render tools()}
        </span>{/if}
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

{#snippet reloadButton(what: ReloadWhat, label: string)}
  {#if running}
    <button
      type="button"
      class="flex h-5 items-center gap-1 rounded px-1 text-[11px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-50"
      title={label}
      aria-label={label}
      disabled={part?.working !== null}
      data-reload={what}
      onclick={() => reload(what)}
    >
      {#if part?.working === what}<LoaderCircle class="size-3 animate-spin" />{:else}<RefreshCw
          class="size-3"
        />{/if}{t('extensions.reload')}
    </button>
  {/if}
{/snippet}

{#snippet newMark(key: string)}
  {#if added.has(key)}<span
      class="ml-1.5 rounded border border-state-attention/40 px-1 text-[10.5px] text-state-attention"
      title={t('extensions.new.title')}
      data-new
    >
      {t('extensions.new')}
    </span>{/if}
{/snippet}

{#if !session || !part || !choices || (!loaded && rows.length === 0 && !catalog && choiceCount(choices) === 0)}
  <PanelEmpty icon={Blocks} text={t('extensions.empty')} />
{:else}
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5" data-extensions-tab>
    {#if !session.running}
      {@render note(t('extensions.notRunning'), Info)}
    {/if}
    {#if part.pending && session.running}
      <div
        class="mb-3 flex items-center gap-2 rounded-md border border-border bg-hover/40 px-2.5 py-1.5 text-[12px] text-body"
        data-choices-pending
      >
        <Info class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span class="min-w-0 flex-1">{t('extensions.choices.pending')}</span>
        <button
          type="button"
          class="shrink-0 rounded-md border border-border px-2 py-0.5 text-[11.5px] text-foreground hover:bg-hover"
          data-apply-now
          onclick={() => (part.restartAsk = true)}
        >
          {t('extensions.choices.applyNow')}
        </button>
      </div>
    {/if}
    {#if part.choiceError && !part.held && !part.restartAsk}
      <p
        class="mb-2 flex items-start gap-1.5 text-[12px] leading-4 text-state-error"
        role="alert"
        data-choice-error
      >
        <TriangleAlert class="mt-px size-3 shrink-0" aria-hidden="true" />{t('extensions.choice.failed', {
          message: part.choiceError.message || part.choiceError.code || part.choiceError.kind,
        })}
      </p>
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
              isNew={added.has(`servers:${row.name}`)}
              onAnswer={(a) => reads.after(a)}
            />
          {/each}
        </ul>
      {/if}
      {#if connectors.length > 0 || choices.connectorsOff}
        <div class="mt-2 flex items-start gap-2 text-[12.5px]" data-connectors-choice>
          <div class="min-w-0 flex-1">
            <p class="text-body">{t('extensions.connectors')}</p>
            <p class="text-[11.5px] leading-4 text-faint">{t('extensions.connectors.hint')}</p>
          </div>
          <ChoiceSwitch
            on={!choices.connectorsOff}
            label={t('extensions.connectors')}
            disabled={busy('connectors')}
            data="connectors"
            onToggle={() => choose({ kind: 'connectors', off: !choices.connectorsOff })}
          />
        </div>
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
      {#if part.installedError}
        {@render note(
          t('extensions.plugins.notRead', {
            message: part.installedError.message || part.installedError.code || part.installedError.kind,
          }),
          Info,
        )}
      {/if}
      {#if plugins.length === 0}
        <p class="text-[12.5px] text-muted-foreground">{t('extensions.plugins.none')}</p>
      {:else}
        <ul class="flex flex-col gap-1.5" data-plugins>
          {#each plugins as p (p.name)}
            <li
              class="text-[12.5px]"
              data-plugin={p.name}
              data-own={p.own ? '' : undefined}
              data-plugin-on={p.on ? '' : undefined}
            >
              <div class="flex items-center gap-2">
                <span
                  class={cn(
                    'min-w-0 flex-1 truncate',
                    !p.loaded && p.errors.length > 0
                      ? 'text-state-error'
                      : p.on
                        ? 'text-body'
                        : 'text-muted-foreground',
                  )}
                  title={p.id ?? p.path ?? p.name}
                >
                  {p.own ? t('extensions.plugin.bridge') : p.name}{@render newMark(`plugins:${p.name}`)}
                </span>
                {#if !p.loaded && p.errors.length > 0}<span class="shrink-0 text-[12px] text-state-error">
                    {t('extensions.plugin.failed')}
                  </span>{:else if p.chosen === false}<span
                    class="shrink-0 text-[11.5px] text-muted-foreground"
                  >
                    {t('extensions.offInChat')}
                  </span>{:else if p.chosen === true}<span
                    class="shrink-0 text-[11.5px] text-muted-foreground"
                  >
                    {t('extensions.onInChat')}
                  </span>{:else if !p.on && !p.own}<span class="shrink-0 text-[11.5px] text-faint">
                    {t('extensions.offInSettings')}
                  </span>{/if}
                {#if p.switchable}
                  {@const change = pluginToggle(p)}
                  <ChoiceSwitch
                    on={p.on}
                    label={t('extensions.choice.switch', { name: p.name })}
                    disabled={!change || busy(`plugin:${p.id}`)}
                    data={p.id ?? p.name}
                    onToggle={() => {
                      if (change) choose(change);
                    }}
                  />
                {:else if marks.extensionsReadOnly && !p.own}
                  <Lock class="size-3 shrink-0 text-faint" aria-label={t('extensions.policy.locked')} />
                {/if}
              </div>
              {#if p.own}
                <p class="text-[11.5px] leading-4 text-faint">{t('extensions.plugin.bridgeHint')}</p>
              {:else if !p.switchable && !marks.extensionsReadOnly && part.installed !== null}
                <p class="text-[11.5px] leading-4 text-faint">{t('extensions.choice.noId')}</p>
              {/if}
              {#if p.id && part.choices.plugins[p.id] === true && !part.installed?.some((i) => i.id === p.id) && part.installed !== null}
                <p class="text-[11.5px] leading-4 text-state-attention">
                  {t('extensions.choice.skipped', { name: p.name })}
                </p>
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
      {#if part.installed === null && !part.installedError && open}
        <p class="mt-1 flex items-center gap-1.5 text-[11.5px] text-faint">
          <LoaderCircle class="size-3 animate-spin" />{t('extensions.plugins.loading')}
        </p>
      {/if}
    {/snippet}
    {#snippet pluginTools()}
      {@render reloadButton('plugins', t('extensions.reload.plugins'))}
    {/snippet}
    {@render group(
      t('extensions.plugins'),
      plugins.length > 0 ? String(plugins.filter((p) => p.on).length) : null,
      pluginList,
      'plugins',
      pluginTools,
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
              {@const state = skillState(s.name, choices)}
              <li
                class="flex items-center gap-3 py-0.5 text-[12.5px]"
                data-skill={s.name}
                data-skill-state={state}
              >
                <span
                  class={cn(
                    'min-w-0 flex-1 truncate',
                    state === 'off' ? 'text-muted-foreground' : 'text-body',
                  )}
                >
                  {s.name}{#if (named.skills.get(s.name) ?? 0) > 0}<span class="ml-1.5 text-faint">
                      {t('extensions.used', { count: named.skills.get(s.name) ?? 0 })}
                    </span>{/if}{@render newMark(`skills:${s.name}`)}
                </span>
                {#if s.tokens !== null}<span class="font-mono text-muted-foreground tabular-nums">
                    {formatTokens(s.tokens)}
                  </span>{/if}
                {#if skillSwitchable(s.name, marks)}
                  <select
                    class="h-6 shrink-0 rounded-md border border-border bg-input px-1.5 text-[11.5px] text-foreground outline-none focus-visible:border-foreground/50 disabled:opacity-50"
                    aria-label={t('extensions.skill.state', { name: s.name })}
                    value={state}
                    disabled={busy(`skill:${s.name}`)}
                    data-skill-select={s.name}
                    onchange={(e) =>
                      choose(skillChange(s.name, (e.currentTarget as HTMLSelectElement).value as SkillState))}
                  >
                    {#each SKILL_STATES as option (option)}
                      <option value={option}>{t(STATE_KEY[option])}</option>
                    {/each}
                  </select>
                {/if}
              </li>
            {/each}
          </ul>
        {/each}
        {#if hidden !== null}
          <p class="mt-1 text-[11.5px] text-state-attention" data-skills-not-listed>
            {t('extensions.skills.notListed', { count: hidden })}
          </p>
        {/if}
        {#if !marks.extensionsReadOnly && listedSkills.some((n) => n.includes(':'))}
          <p class="mt-1 text-[11.5px] text-faint">{t('extensions.skills.pluginHint')}</p>
        {/if}
      {/if}
    {/snippet}
    {#snippet skillTools()}
      {@render reloadButton('skills', t('extensions.reload.skills'))}
    {/snippet}
    {@render group(
      t('extensions.skills'),
      loaded && loaded.skills.length > 0 ? String(loaded.skills.length) : null,
      skillList,
      'skills',
      skillTools,
    )}

    {#snippet agentList()}
      {#if !agentsSwitchable(marks) && agents.length > 0}
        {@render note(t('extensions.agents.policy'), Lock, 'policy')}
      {/if}
      {#if agents.length === 0}
        <p class="text-[12.5px] text-muted-foreground">{t('extensions.agents.none')}</p>
      {:else}
        <ul class="flex flex-col">
          {#each agents as a (a.name)}
            <li
              class="flex items-center gap-3 py-0.5 text-[12.5px]"
              data-agent={a.name}
              data-agent-off={a.off ? '' : undefined}
            >
              <span class={cn('min-w-0 flex-1 truncate', a.off ? 'text-muted-foreground' : 'text-body')}>
                {a.name}{#if (named.agents.get(a.name) ?? 0) > 0}<span class="ml-1.5 text-faint">
                    {t('extensions.used', { count: named.agents.get(a.name) ?? 0 })}
                  </span>{/if}{@render newMark(`agents:${a.name}`)}
              </span>
              {#if a.off}<span class="shrink-0 text-[11.5px] text-muted-foreground">
                  {t('extensions.offInChat')}
                </span>{:else if a.model}<span class="text-[11.5px] text-muted-foreground">
                  {a.model}
                </span>{/if}
              {#if agentsSwitchable(marks)}
                <ChoiceSwitch
                  on={!a.off}
                  label={t('extensions.choice.switch', { name: a.name })}
                  hint={t('extensions.outputStyle.nextStart')}
                  disabled={busy(`agent:${a.name}`)}
                  data={`agent:${a.name}`}
                  onToggle={() => choose({ kind: 'agent', name: a.name, off: !a.off })}
                />
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/snippet}
    {@render group(
      t('extensions.agents'),
      agents.length > 0 ? String(agents.filter((a) => !a.off).length) : null,
      agentList,
      'agents',
    )}

    {#snippet styleLine()}
      <div class="flex items-center gap-2 text-[12.5px]" data-output-style>
        <span class="min-w-0 flex-1 truncate text-body">
          {!style || style === 'default' ? t('extensions.outputStyle.default') : style}
          {#if (catalog?.outputStyles.length ?? 0) > 1}
            <span class="ml-1.5 text-faint">
              {t('extensions.outputStyle.available', { count: catalog?.outputStyles.length ?? 0 })}
            </span>
          {/if}
        </span>
        {#if styles.length > 0}
          <select
            class="h-6 max-w-40 shrink-0 rounded-md border border-border bg-input px-1.5 text-[11.5px] text-foreground outline-none focus-visible:border-foreground/50 disabled:opacity-50"
            aria-label={t('extensions.outputStyle.pick')}
            value={choices.outputStyle ?? ''}
            disabled={busy('outputStyle')}
            data-style-select
            onchange={(e) => {
              const v = (e.currentTarget as HTMLSelectElement).value;
              choose({ kind: 'outputStyle', style: v === '' ? null : v });
            }}
          >
            <option value="">{t('extensions.outputStyle.account')}</option>
            {#each styles as s (s)}
              <option value={s}>{s === 'default' ? t('extensions.outputStyle.default') : s}</option>
            {/each}
          </select>
        {/if}
      </div>
      {#if choices.outputStyle !== null}
        <p class="mt-0.5 text-[11.5px] leading-4 text-faint">{t('extensions.outputStyle.nextStart')}</p>
      {/if}
    {/snippet}
    {#snippet styleTools()}
      {@render reloadButton('outputStyles', t('extensions.reload.styles'))}
    {/snippet}
    {@render group(t('extensions.outputStyle'), null, styleLine, 'outputStyle', styleTools)}
  </div>
  {#if part.signIn}
    <McpSignInDialog {session} {reads} />
  {/if}
  {#if part.toggleAsk}
    <McpToggleDialog {session} {reads} />
  {/if}
  <ChoiceDialogs {session} />
{/if}
