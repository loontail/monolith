<script lang="ts">
  // The page of one consumer of the context, opened from Usage's Where it goes ("‹ Usage"): what it
  // takes, its share of the window and what those tokens are, then what the CLI's context report
  // says it is made of. Messages: the kinds, the tools and the attachments. System tools: their
  // names, counted together (the CLI counts no tool on its own). System prompt: its tokens only
  // (Claude Code shows no text of it) and what is counted beside it. Instructions, skills, MCP tools
  // and notes, agents: each with its tokens; a file the CLI named opens in an editor tab.
  import {
    BarRow,
    CardList,
    EmptyState,
    ErrorState,
    ItemRow,
    KeyValueRow,
    LoadingState,
    Notice,
    Tip,
  } from '$lib/components/ui';
  import { Bot, EyeOff } from '$lib/components/ui/icons';
  import { modelName } from '$lib/chat/models';
  import { share } from '$lib/context/format';
  import { sourceWord } from '$lib/context/model';
  import {
    builtInTools,
    categoryTokens,
    consumerHead,
    counted,
    CONSUMER_NAME,
    mcpByServer,
    tokenLines,
    type Consumer,
    type ContextPage,
  } from '$lib/context/pages';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import type { LoadedView } from './loaded.svelte';
  import McpToolsList from './McpToolsList.svelte';
  import MessagesList from './MessagesList.svelte';
  import { openContextFile } from './open';
  import PageHead from './PageHead.svelte';
  import SkillsList from './SkillsList.svelte';

  interface Props {
    session: LiveSession;
    loaded: LoadedView;
    consumer: Consumer;
    onopen: (page: ContextPage) => void;
    onreveal: (item: string) => void;
    onback: () => void;
  }

  let { session, loaded, consumer, onopen, onreveal, onback }: Props = $props();
  const t = i18n.t;
  const program = t('ctx.program');

  let report = $derived(loaded.report);
  let total = $derived(categoryTokens(report, consumer));
  let error = $derived(report ? null : (sessions.usage.viewErrors.get(session.id) ?? null));
  let tools = $derived(builtInTools(session.init?.tools ?? []));
  let byServer = $derived(mcpByServer(report));
  let more = $derived.by((): string | null => {
    if (!report) return null;
    switch (consumer) {
      case 'skills': {
        const n = report.skills.included ?? report.skills.items.length;
        return counted(n, 'ctx.skills.count.one', 'ctx.skills.count.many', t);
      }
      case 'memory_files':
        return counted(report.memoryFiles.length, 'ctx.home.files.one', 'ctx.home.files.many', t);
      case 'custom_agents':
        return counted(report.agents.length, 'ctx.agents.count.one', 'ctx.agents.count.many', t);
      case 'mcp_tools': {
        const shown = byServer.filter((s) => s.tools.length > 0);
        const n = shown.reduce((sum, s) => sum + s.tools.length, 0);
        return `${counted(n, 'ctx.tools.count.one', 'ctx.tools.count.many', t)} · ${counted(shown.length, 'ctx.home.servers.one', 'ctx.home.servers.many', t)}`;
      }
      case 'mcp_instructions':
        return counted(report.mcpInstructions.length, 'ctx.home.servers.one', 'ctx.home.servers.many', t);
      case 'system_tools':
        return tools.length > 0
          ? counted(tools.length, 'ctx.tools.count.one', 'ctx.tools.count.many', t)
          : null;
      default:
        return null;
    }
  });
  let head = $derived(consumerHead(consumer, report, t, more));
  const openFile = (path: string) => void openContextFile(session, path);

  // ---- System prompt ----

  /** What the CLI counts beside the prompt, each with its own page. */
  let apart = $derived(
    tokenLines(
      (['system_tools', 'memory_files', 'skills'] as const).flatMap((id) => {
        const tokens = categoryTokens(report, id);
        return tokens === null || tokens <= 0 ? [] : [{ key: id, name: t(CONSUMER_NAME[id]), tokens }];
      }),
    ),
  );
  let outputStyle = $derived(
    session.parts.extensions.loaded?.outputStyle ?? session.parts.extensions.catalog?.outputStyle ?? null,
  );

  // ---- Lists of the report ----

  let files = $derived(loaded.files ?? []);
  let systemDeferred = $derived(categoryTokens(report, 'system_tools_deferred'));
  let notes = $derived(
    tokenLines(
      [...(report?.mcpInstructions ?? [])]
        .sort((a, b) => b.tokens - a.tokens)
        .map((n) => ({ key: n.serverName, name: n.serverName, tokens: n.tokens })),
      total,
    ),
  );
  let agents = $derived(
    [...(report?.agents ?? [])]
      .sort((a, b) => b.tokens - a.tokens)
      .map((a) => ({
        key: `agent:${a.agentType}`,
        name: a.agentType.includes(':') ? a.agentType.slice(a.agentType.indexOf(':') + 1) : a.agentType,
        source:
          a.source === 'plugin' && a.pluginId
            ? t('ctx.source.plugin', { name: a.pluginId.split('@')[0] ?? a.pluginId })
            : sourceWord(a.source, t),
        path: a.path,
        value: share(a.tokens),
      })),
  );
</script>

<PageHead
  back={t('ctx.page.usage')}
  {onback}
  title={head.title}
  value={head.value}
  share={head.share}
  about={head.about}
/>

{#if !report}
  <CardList data-group="report">
    {#if error}
      <ErrorState
        scale="row"
        text={t('ctx.usage.noAnswer', { program })}
        actions={[
          { label: t('ctx.tryAgain'), onclick: () => void sessions.usage.viewReads(session.id, true) },
        ]}
      />
    {:else if loaded.reportReading}
      <LoadingState scale="row" text={t('ctx.reading')} />
    {:else}
      <EmptyState scale="row" text={t('ctx.notReported')} />
    {/if}
  </CardList>
{:else if consumer === 'messages'}
  <MessagesList breakdown={report.messageBreakdown} {total} />
{:else if consumer === 'skills'}
  <SkillsList {session} skills={loaded.skills} {total} onopen={openFile} />
{:else if consumer === 'mcp_tools'}
  <McpToolsList {report} servers={loaded.servers} {onreveal} />
{:else if consumer === 'system_prompt'}
  <Notice icon={EyeOff} tone="muted" data-prompt-hidden>
    {t('ctx.prompt.hidden', { program })}
  </Notice>
  {#if apart.length > 0}
    <CardList label={t('ctx.prompt.apart')} data-group="apart">
      {#each apart as line (line.key)}
        {@const page = `usage:${line.key}` as ContextPage}
        <BarRow
          name={line.name}
          percent={line.percent}
          value={line.value}
          tone="muted"
          onclick={() => onopen(page)}
          data-opens={page}
        />
      {/each}
    </CardList>
  {/if}
  <CardList label={t('ctx.prompt.known')} data-group="known">
    {#if outputStyle}<KeyValueRow name={t('ctx.prompt.style')} value={outputStyle} />{/if}
    <KeyValueRow
      name={t('ctx.prompt.model')}
      value={modelName(report.model ?? '') ?? report.model ?? t('ctx.none')}
    />
  </CardList>
{:else if consumer === 'system_tools'}
  <CardList label={t('ctx.tools.list')} data-group="tools">
    {#if tools.length > 0}
      <p class="mono px-[13px] py-[9px] text-label leading-normal wrap-anywhere text-nav" data-tool-names>
        {tools.join(', ')}
      </p>
    {:else}
      <EmptyState scale="row" text={t('ctx.notReported')} />
    {/if}
  </CardList>
  {#if systemDeferred}
    <CardList label={t('ctx.tools.deferred')} data-group="deferred">
      <ItemRow size="one" title={t('ctx.tools.deferredText')} value={share(systemDeferred)} />
    </CardList>
  {/if}
{:else if consumer === 'memory_files'}
  <CardList label={t('ctx.files.list')} hint={t('ctx.page.tokens')} data-group="files">
    {#each files as f (f.key)}
      <Tip text={f.title}>
        {#snippet children({ props })}
          <ItemRow
            {...props}
            size="compact"
            file={{ name: f.name }}
            title={f.name}
            source={f.source ?? undefined}
            value={share(f.tokens)}
            onclick={() => openFile(f.path)}
            data-item={f.key}
          />
        {/snippet}
      </Tip>
    {/each}
    {#if files.length === 0}<EmptyState scale="row" text={t('ctx.empty.instructions')} />{/if}
  </CardList>
{:else if consumer === 'mcp_instructions'}
  <CardList label={t('ctx.mcp.byServer')} hint={t('ctx.page.tokens')} data-group="notes">
    {#each notes as line (line.key)}
      <BarRow name={line.name} percent={line.percent} value={line.value} tone="muted" data-note={line.key} />
    {/each}
    {#if notes.length === 0}<EmptyState scale="row" text={t('ctx.notReported')} />{/if}
  </CardList>
{:else if consumer === 'custom_agents'}
  <CardList label={t('ctx.page.listed')} hint={t('ctx.page.tokens')} data-group="agents">
    {#each agents as a (a.key)}
      {@const path = a.path}
      <ItemRow
        size="compact"
        icon={Bot}
        iconSize={14}
        title={a.name}
        source={a.source ?? undefined}
        value={a.value}
        onclick={path ? () => openFile(path) : undefined}
        data-item={a.key}
      />
    {/each}
    {#if agents.length === 0}<EmptyState scale="row" text={t('ctx.empty.agents')} />{/if}
  </CardList>
{/if}
