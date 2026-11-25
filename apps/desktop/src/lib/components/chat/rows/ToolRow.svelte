<script lang="ts">
  // One tool call as a compact row: an icon by kind, a verb plus its target, a spinner
  // while it runs and a red mark when it failed. It expands to the input and result. When
  // its permission card was answered, the row says how (the card folds into it, P0-4).
  // Hidden characters in the target show as tokens (BT-06).
  //
  // W2-05: while its input still streams the row reads "Writing <name>… 12 KB" (E3); while
  // a card asks about it, "Waiting for approval" (E8); when the CLI denied it without a
  // card, "Denied by auto mode: <tool> <target> · <reason>". Rows that ran inside the call
  // (a forked Skill, G19) show when it expands.
  //
  // W3-01c: a Workflow call's row follows its run ("Running in background · 3 tools · 9k ·
  // 1:02", then how it ended), and a scheduling call's row says when its job fires next
  // while it is pending (from the chat's Activity store; display only).
  //
  // W3-02c: an MCP call carries a chip with its server and the server's source ("tracker ·
  // Plugin issue-kit"); a skill reads "Used skill triage (issue-kit)".
  //
  // W3-06b: a shell call's commit, push, branch and pull-request chips sit in the row; the
  // images its result carried (or a PDF's pages) show under it without expanding.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { formatElapsed, taskFacts } from '$lib/activity/model';
  import { formatBytes } from '$lib/chat/composer';
  import { formatClock, formatTokens } from '$lib/chat/format';
  import { chatRows, type ToolItem } from '$lib/chat/timeline.svelte';
  import { denialLabel, mcpServerName, toolStatus, toolView, type ToolView } from '$lib/chat/tools';
  import { serverChip, skillChip } from '$lib/extensions/chips';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import VisibleText from '../../cards/VisibleText.svelte';
  import { firstChangedLine, gitChips, patchOf, readFacts, readLine } from '$lib/chat/cards';
  import { pathCandidate } from '$lib/workspace/links';
  import { chatPaths } from '../paths';
  import { resolvedPath } from '../resolved.svelte';
  import GitChips from './cards/GitChips.svelte';
  import ImageStrip from './cards/ImageStrip.svelte';
  import ChatRowView from './ChatRowView.svelte';
  import { rowSources } from './sources';
  import ToolDetails from './ToolDetails.svelte';
  import ToolIcon from './ToolIcon.svelte';

  let { tool, cwd }: { tool: ToolItem; cwd: string | null } = $props();
  const t = i18n.t;
  const sources = rowSources();
  let open = $state(false);

  let base = $derived(
    toolView(
      {
        name: tool.name,
        kind: tool.toolKind,
        input: tool.input,
        phase: tool.phase,
        result: tool.result,
        mcpServer: tool.mcpServer,
      },
      cwd,
      tool.toolKind === 'edit' || tool.toolKind === 'write' ? tool.diffs : null,
    ),
  );
  // An MCP call's server as a chip with its source, instead of the plain "on <server>".
  let server = $derived.by(() => {
    if (tool.toolKind !== 'mcp') return null;
    const name = mcpServerName(tool.name, tool.mcpServer);
    return name ? serverChip(name, sources?.servers() ?? []) : null;
  });
  // A plain skill name gets the source a context breakdown reported for it.
  let view = $derived.by((): ToolView => {
    if (server) return { ...base, note: null };
    if (tool.toolKind !== 'skill' || base.note || !sources) return base;
    const from = skillChip(base.title, sources.report()).from;
    return from ? { ...base, note: from } : base;
  });
  let serverSource = $derived(server?.source ? t(server.source.key, { name: server.source.name ?? '' }) : '');
  const FOLD: Record<string, MessageKey> = {
    allowOnce: 'card.fold.allowOnce',
    allowSession: 'card.fold.allowSession',
    allowAlways: 'card.fold.allowAlways',
    deny: 'card.fold.deny',
  };
  let card = $derived(sessions.cardForTool(tool.key));
  let answered = $derived.by(() => {
    if (!card || card.status !== 'answered' || card.request.kind.type !== 'permission') return null;
    const option = card.request.options.find((o) => o.id === card.answeredWith);
    return { key: FOLD[option?.kind ?? ''] ?? 'card.fold.other', deny: option?.kind === 'deny' };
  });
  // The timeline follows the card events; the cards store also knows the cards a re-attach
  // fetched without events.
  let status = $derived(
    toolStatus({
      phase: tool.phase,
      provisional: tool.provisional,
      waiting: tool.waiting || card?.status === 'open' || card?.status === 'sending',
      denial: tool.denial,
    }),
  );
  let duration = $derived.by(() => {
    const ms = tool.durationMs;
    if (ms === null || ms < 100 || status === 'denied') return '';
    return ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;
  });
  let rows = $derived(open && tool.children.length > 0 ? chatRows(tool.children) : []);

  // W3-01c: the workflow's run, and the job a scheduling call made.
  let owner = $derived(tool.toolKind === 'workflow' ? sessions.taskOwner(null, tool.key) : null);
  let run = $derived(owner?.parts.activity.taskOf(null, tool.key) ?? null);
  let job = $derived(tool.toolKind === 'schedule' ? sessions.jobForTool(tool.key) : null);
  let now = $state(Date.now());
  $effect(() => {
    if (run?.status !== 'running') return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  const RUN_STATUS: Record<string, MessageKey> = {
    running: 'tool.workflow.run.running',
    completed: 'activity.status.completed',
    failed: 'activity.status.failed',
    stopped: 'activity.status.stopped',
  };
  let runFacts = $derived.by((): string[] => {
    if (!run) return [];
    const facts = taskFacts(run, now, { usage: owner?.parts.activity.usageOf(run) });
    const out = [t(RUN_STATUS[run.status] ?? 'activity.status.stopped')];
    if (facts.tools !== null)
      out.push(t(facts.tools === 1 ? 'activity.tools.one' : 'activity.tools', { count: facts.tools }));
    if (facts.tokens !== null) out.push(t('activity.tokens', { tokens: formatTokens(facts.tokens) }));
    if (facts.elapsedMs >= 1000) out.push(formatElapsed(facts.elapsedMs));
    return out;
  });
  let reason = $derived(tool.denial ? tool.denial.reason || tool.denial.message : '');

  // The file a Read, Edit or Write names opens in a tab from its target (W3-13 phase B):
  // an Edit at its new text, Ctrl+click keeps the tab. The row itself still expands.
  // W3-06b: the target is a link only once the core found the file in the chat's roots; a
  // Read opens at its first shown line, an Edit or a Write at the first line its own patch
  // added; a right click opens the path menu.
  const paths = chatPaths();
  let file = $derived.by(() => {
    if (!paths || !['read', 'edit', 'write'].includes(tool.toolKind)) return null;
    const input = tool.input as Record<string, unknown> | null;
    const path = input?.file_path ?? input?.notebook_path;
    return typeof path === 'string' && pathCandidate(path) ? path : null;
  });
  const where = resolvedPath(paths, () => file);
  let resolved = $derived(where.value);
  let linked = $derived(resolved && !resolved.isDir ? resolved : null);
  let structured = $derived(tool.result?.structured ?? null);
  let line = $derived(
    tool.toolKind === 'read' ? readLine(tool.input, structured) : firstChangedLine(patchOf(structured)),
  );
  // Inline previews under the row, shown without expanding it: a PDF's pages, else the
  // images the result carried (a screenshot, a Read of an image).
  let read = $derived(tool.toolKind === 'read' ? readFacts(structured) : null);
  let pdf = $derived(read && (read.type === 'pdf' || read.type === 'parts') ? read : null);
  let images = $derived(tool.result?.images ?? []);
  let git = $derived(gitChips(structured));
  let find = $derived.by(() => {
    const input = tool.input as Record<string, unknown> | null;
    const edits = Array.isArray(input?.edits) ? (input.edits as Record<string, unknown>[]) : [];
    const text = input?.new_string ?? edits[0]?.new_string;
    const before = input?.old_string ?? edits[0]?.old_string;
    if (typeof text !== 'string') return null;
    // The first line the edit added, else its first line.
    const old = new Set(typeof before === 'string' ? before.split('\n') : []);
    const lines = text.split('\n').filter((l) => l.trim());
    return lines.find((l) => !old.has(l)) ?? lines[0] ?? null;
  });

  function openFile(event: MouseEvent): void {
    if (!paths || !linked) return;
    event.preventDefault();
    event.stopPropagation();
    paths.open(linked, line, {
      keep: event.ctrlKey || event.metaKey,
      background: event.button === 1,
      find: line ? null : find,
    });
  }

  function fileMenu(event: MouseEvent): void {
    if (!paths || !file) return;
    event.preventDefault();
    event.stopPropagation();
    paths.menu(event, { path: file, line, resolved: resolved ?? null });
  }
</script>

<div data-tool-row={tool.toolKind} data-phase={tool.phase} data-status={status}>
  <button
    type="button"
    class="group/tool -mx-2 flex h-8 w-[calc(100%+16px)] min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover"
    aria-expanded={open}
    title={status === 'writing'
      ? t('tool.writingTitle')
      : status === 'waiting'
        ? t('tool.waitingTitle')
        : status === 'denied'
          ? t('tool.denied.title')
          : view.title}
    onclick={() => (open = !open)}
  >
    <ToolIcon kind={tool.toolKind} phase={status} />
    <span class="flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
      {#if status === 'writing' || status === 'stopped'}
        <span class={cn('shrink-0 text-muted-foreground', status === 'writing' && 'shimmer')}>
          {t(status === 'writing' ? 'tool.writing' : 'tool.stopped')}
        </span>
        <code class="min-w-0 truncate font-mono text-[12.5px] text-body">{tool.name}</code>
        {#if status === 'writing'}
          <!-- "Writing Write… 12 KB": the ellipsis joins the name. -->
          <span class="-ml-1.5 shrink-0 text-faint tabular-nums" data-input-bytes>
            …{tool.inputBytes >= 1024 ? ` ${formatBytes(tool.inputBytes)}` : ''}
          </span>
        {/if}
      {:else}
        {#if status === 'waiting'}
          <span class="shrink-0 text-muted-foreground" data-waiting>{t('tool.waiting')}</span>
        {:else if status === 'denied' && tool.denial}
          <span class="shrink-0 text-muted-foreground" data-denied={tool.denial.by}>
            {t(denialLabel(tool.denial))}
          </span>
          <span class="shrink-0 text-body">{tool.name}</span>
        {:else}
          <span class={cn('shrink-0 text-muted-foreground', status === 'running' && 'shimmer')}>
            {t(view.verb)}
          </span>
        {/if}
        {#if view.target}
          <!-- The path is a mouse shortcut inside the row's button (its keys expand the row); the
               same file opens by keyboard from Changes and Files (W3-13 phase B). -->
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
          <code
            class={cn('min-w-0 truncate font-mono text-[12.5px] text-body', linked && 'path-link')}
            title={linked ? t('layout.tab.openHint', { path: linked.display }) : undefined}
            data-path-link={linked ? 'tool' : undefined}
            onclick={linked ? (e) => openFile(e) : undefined}
            onauxclick={linked
              ? (e) => {
                  if (e.button === 1) openFile(e);
                }
              : undefined}
            oncontextmenu={file ? fileMenu : undefined}
          >
            <VisibleText text={view.target} />
          </code>
        {/if}
        {#if server && status !== 'denied'}
          <span
            class="min-w-0 truncate self-center rounded-full border border-border px-1.5 text-[11px] leading-[18px] text-muted-foreground"
            title={serverSource
              ? t('extensions.chip.serverFrom', { name: server.full, source: serverSource })
              : t('extensions.chip.server', { name: server.full })}
            data-mcp-chip={server.full}
          >
            <VisibleText text={server.name} />{#if serverSource}<span class="text-faint">
                {` · ${serverSource}`}
              </span>{/if}
          </span>
        {/if}
        {#if status === 'denied'}
          {#if reason}
            <span class="min-w-0 truncate text-faint" data-denial-reason>
              · <VisibleText text={reason} />
            </span>
          {/if}
        {:else}
          {#if view.note && !run}
            <span class="shrink-0 text-faint">
              {t(view.note.key, {
                count: view.note.count ?? 0,
                name: view.note.name ?? '',
                total: view.note.total ?? 0,
              })}
            </span>
          {/if}
          {#if view.detail && !run}
            <span class="min-w-0 truncate text-faint" data-tool-detail>
              · <VisibleText text={view.detail} />
            </span>
          {/if}
          {#if runFacts.length > 0}
            <span
              class={cn('shrink-0 text-faint tabular-nums', run?.status === 'failed' && 'text-state-error')}
              data-workflow-run={run?.status}
            >
              · {runFacts.join(' · ')}
            </span>
          {/if}
          {#if job && job.nextFireAt !== null}
            <span class="shrink-0 text-faint tabular-nums" data-job-next>
              · {t(job.recurring ? 'activity.job.next' : 'activity.job.at', {
                time: formatClock(job.nextFireAt),
              })}
            </span>
          {/if}
          {#if tool.toolCount > 0}
            <span class="shrink-0 text-faint tabular-nums">
              · {t(tool.toolCount === 1 ? 'tool.note.steps.one' : 'tool.note.steps', {
                count: tool.toolCount,
              })}
            </span>
          {/if}
          {#if git.length > 0}
            <GitChips chips={git} />
          {/if}
        {/if}
      {/if}
    </span>
    {#if status !== 'denied' && view.counts && (view.counts.added > 0 || view.counts.removed > 0)}
      <span class="shrink-0 font-mono text-[11.5px] tabular-nums">
        <span class="text-state-done">+{view.counts.added}</span>
        {#if view.counts.removed > 0}<span class="ml-0.5 text-state-error">−{view.counts.removed}</span>{/if}
      </span>
    {/if}
    {#if answered && status !== 'denied'}
      <span
        class={cn('shrink-0 text-[12px]', answered.deny ? 'text-state-error' : 'text-faint')}
        data-tool-answer
      >
        · {t(answered.key)}
      </span>
    {/if}
    {#if status === 'failed' && !answered?.deny}
      <span class="shrink-0 text-[12px] text-state-error">{t('tool.failed')}</span>
    {/if}
    {#if duration}
      <span
        class="shrink-0 text-[11.5px] text-faint tabular-nums opacity-0 transition-opacity duration-150 group-hover/tool:opacity-100"
      >
        {duration}
      </span>
    {/if}
    <ChevronRight
      class={cn(
        'size-3.5 shrink-0 text-faint opacity-0 transition-[transform,opacity] duration-150 group-hover/tool:opacity-100',
        open && 'rotate-90 opacity-100',
      )}
    />
    <span class="flex-1"></span>
  </button>
  {#if pdf && file && status !== 'denied'}
    <div class="mt-1 mb-1.5 ml-[26px]">
      {#await import('./cards/PdfCard.svelte') then m}
        <m.default facts={pdf} path={file} shownPath={view.target ?? file} {images} />
      {/await}
    </div>
  {:else if images.length > 0 && status !== 'denied'}
    <div class="mt-1 mb-1.5 ml-[26px]"><ImageStrip {images} /></div>
  {/if}
  {#if open}
    {#if rows.length > 0}
      <div class="mt-0.5 ml-[7px] border-l border-border pl-[17px]" data-tool-children>
        {#each rows as row (row.key)}
          <ChatRowView {row} {cwd} nested />
        {/each}
      </div>
    {/if}
    {#if !tool.provisional}
      <ToolDetails {tool} {cwd} />
    {/if}
  {/if}
</div>
