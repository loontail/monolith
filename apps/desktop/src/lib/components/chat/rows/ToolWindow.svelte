<script lang="ts">
  // A call as a small window of its own (chat/windows.ts says what is in it): a title bar with the
  // sign of its kind, its name, what it acted on and its time; inside what it did, by its kind; at the
  // foot a status row (an exit code, the lines read, how it was allowed, why it was denied). While it
  // runs a spinner stands for its sign, its clock counts and a thin bar moves under its title. A
  // call that failed or was denied is the same window in red; one that waits for the user's answer,
  // in amber. Long content is cut inside it, with "Show all" (`open` is kept by the transcript).
  import { CopyButton, IconButton, Pressable, Spinner, StateMark, Tag, Tip } from '$lib/components/ui';
  import {
    ArrowUpRight,
    Ban,
    Check,
    ChevronDown,
    ChevronUp,
    CircleCheck,
    CircleX,
    ExternalLink,
    FileCode,
    Lock,
    ShieldCheck,
    X,
  } from '$lib/components/ui/icons';
  import { DiffRows, type DiffLine } from '$lib/components/ui';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { ticking } from '$lib/agents/clock.svelte';
  import { agentFacts, gitChips, patchOf, readFacts, resourceLinks, shellFacts } from '$lib/chat/cards';
  import { foldContext } from '$lib/cards/diff';
  import { formatBytes } from '$lib/chat/composer';
  import { formatClock, formatSpan, formatTook } from '$lib/chat/format';
  import { editPath } from '$lib/chat/edits';
  import { movable } from '$lib/chat/live';
  import { modelName } from '$lib/chat/models';
  import { tokenCount } from '$lib/chat/messages';
  import {
    callView,
    exitCode,
    stepAnswer,
    stepCounts,
    stepFacts,
    stepFile,
    stepMark,
    stepSince,
    stepTook,
    stepWords,
  } from '$lib/chat/steps';
  import { baseName, denialLabel, hostOf, mcpServerName, mcpToolName, relativePath } from '$lib/chat/tools';
  import { agentChip, serverChip } from '$lib/extensions/chips';
  import type { ChatItem } from '$lib/chat/timeline.svelte';
  import type { WindowStep } from '$lib/chat/turns';
  import { readRange, serverName, windowBody, windowKind, WINDOW_NAME } from '$lib/chat/windows';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { safeHref } from '$lib/markdown';
  import { links as linkDialog, sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import VisibleText from '../../cards/VisibleText.svelte';
  import { patchLines, proposedLines } from '../diffLines';
  import { chatPaths, clickOptions } from '../paths';
  import GitChips from './cards/GitChips.svelte';
  import TodoItems from './cards/TodoItems.svelte';
  import OutputText from './cards/OutputText.svelte';
  import MoveToBackground from './MoveToBackground.svelte';
  import { rowSources } from './sources';
  import { stepIcon } from './stepIcon';

  interface Props {
    step: WindowStep;
    cwd: string | null;
    /** Its long content is shown whole. */
    open?: boolean;
    onToggle?: () => void;
    /** The chat that runs it: "Run in background" on a command that runs. */
    session?: LiveSession | undefined;
    /** Where an agent's Open goes (the Agents panel's own view); else the panel opens on it. */
    onAgent?: (key: string) => void;
  }

  let { step, cwd, open = false, onToggle, session, onAgent }: Props = $props();
  const t = i18n.t;
  const id = $props.id();
  const paths = chatPaths();

  let kind = $derived(windowKind(step));
  let call = $derived(step.kind === 'call' ? step.item : null);
  let card = $derived(call ? sessions.cardForTool(call.key) : undefined);
  let mark = $derived(stepMark(step, card));
  let answer = $derived(stepAnswer(card));
  let words = $derived(stepWords(step, t, cwd));
  let body = $derived(windowBody(step, open));
  let Icon = $derived(stepIcon(step));
  let red = $derived(mark === 'failed' || mark === 'denied');
  let waits = $derived(mark === 'waits');

  // ---- The title bar ----

  let name = $derived.by(() => {
    if (step.kind === 'denial') return step.item.toolName;
    if (call?.toolKind === 'mcp') return serverName(call.name, call.mcpServer);
    if (kind === 'tool') return words.word;
    return t(WINDOW_NAME[kind]);
  });
  let file = $derived(call && ['read', 'edit', 'write'].includes(call.toolKind) ? editPath(call) : null);
  let target = $derived.by(() => {
    if (file) return relativePath(file, cwd);
    if (kind === 'terminal') return cwd ? `~/${baseName(cwd)}` : '';
    if (kind === 'mcp' && call) return mcpToolName(call.name);
    if (kind === 'plan') return planSays();
    if (kind === 'web' && address) return '';
    return words.target;
  });
  /** Words, not code: an agent's task, a plan, a message. */
  let prose = $derived(
    step.kind === 'agent' ||
      kind === 'plan' ||
      (call !== null && ['message', 'schedule', 'notify', 'workflow'].includes(call.toolKind)),
  );
  /** Where a search looked. */
  let within = $derived.by(() => {
    if (kind !== 'search' || !call) return '';
    const f =
      call.input !== null && typeof call.input === 'object' && !Array.isArray(call.input) ? call.input : {};
    const path = typeof f.path === 'string' ? f.path : '';
    return path ? t('work.within', { path: relativePath(path, cwd) }) : '';
  });
  /** A page's address. */
  let address = $derived.by(() => {
    const input = step.kind === 'page' || (step.kind === 'call' && kind === 'web') ? step.item.input : null;
    const f = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : null;
    const url = f && typeof f.url === 'string' ? safeHref(f.url) : null;
    if (!url) return null;
    const host = hostOf(url);
    const at = url.indexOf(host);
    return { url, host, rest: at < 0 ? '' : url.slice(at + host.length).replace(/^\/$/u, '') };
  });

  function planSays(): string {
    if (body.kind !== 'todo') return '';
    const done = body.todos.filter((todo) => todo.status === 'completed').length;
    return t('work.planDone', { done, count: body.todos.length });
  }

  // Where a server, a skill or an agent comes from, when the chat knows it.
  const sources = rowSources();
  let source = $derived.by((): { text: string; tip: string } | null => {
    const from = (label: { key: MessageKey; name?: string } | null) =>
      label ? t(label.key, { name: label.name ?? '' }) : '';
    let text = '';
    let tip = '';
    if (step.kind === 'agent') text = from(agentChip(step.item.agentType, sources?.report() ?? null).from);
    else if (call?.toolKind === 'mcp') {
      const server = mcpServerName(call.name, call.mcpServer);
      const chip = server ? serverChip(server, sources?.servers() ?? []) : null;
      tip = chip ? from(chip.source) : '';
      text = tip;
    }
    return text ? { text, tip } : null;
  });

  let counts = $derived(stepCounts(step));
  let since = $derived(stepSince(step));
  const clock = ticking(() => since !== null);
  let time = $derived.by(() => {
    if (since !== null) return formatSpan(clock.now - since);
    if (call?.provisional && call.phase === 'running')
      return call.inputBytes > 0 ? formatBytes(call.inputBytes) : '';
    if (step.kind === 'agent' && step.item.phase !== 'running') {
      const facts = agentFacts(step.item.result?.structured);
      return formatTook(facts?.durationMs ?? null);
    }
    return counts ? '' : formatTook(stepTook(step));
  });

  // The file it names opens from its bar, once the core found it in the chat's folders.
  let opens = $derived(paths ? stepFile(step) : null);
  // Asked of the core only on the click: a long chat mounts many windows while it scrolls. What the
  // chat already knows to be no file of its folders has no button.
  let known = $derived(paths && opens ? paths.peek(opens.path) : undefined);
  let linked = $derived(opens !== null && known !== null && !(known?.isDir ?? false));
  async function openFile(event: MouseEvent): Promise<void> {
    if (!paths || !opens) return;
    const options = { ...clickOptions(event), find: opens.find };
    const found = known ?? (await paths.resolve(opens.path));
    if (found && !found.isDir) paths.open(found, opens.line, options);
  }

  // ---- What it says at its foot ----

  let code = $derived(call ? exitCode(call) : null);
  let denial = $derived(step.kind === 'denial' ? step.item.denial : (call?.denial ?? null));
  /** Why it was denied, in the user's words or the CLI's. */
  let why = $derived.by(() => {
    const record = card?.record?.kind === 'permission' ? card.record : null;
    return record?.note || denial?.reason || denial?.message || '';
  });
  let range = $derived(kind === 'read' && call ? readRange(call.result?.structured) : null);
  // What a workflow's run came to, and when a scheduled job fires next.
  let run = $derived(
    call?.toolKind === 'workflow'
      ? (sessions.taskOwner(null, call.key)?.parts.activity.taskOf(null, call.key) ?? null)
      : null,
  );
  const RUN: Readonly<Record<string, MessageKey>> = {
    running: 'work.run.running',
    completed: 'work.run.completed',
    failed: 'work.run.failed',
    stopped: 'work.run.stopped',
  };
  let job = $derived(call?.toolKind === 'schedule' ? sessions.jobForTool(call.key) : null);
  let facts = $derived.by(() => {
    const out = stepFacts(step, t, cwd).filter((f) => !f.startsWith('exit '));
    if (run && RUN[run.status]) out.push(t(RUN[run.status] as MessageKey));
    if (job && job.nextFireAt !== null) out.push(t('work.next', { time: formatClock(job.nextFireAt) }));
    return out;
  });
  let agent = $derived(step.kind === 'agent' ? step.item : null);
  let agentDone = $derived(agent ? agentFacts(agent.result?.structured) : null);
  let moves = $derived(session && step.kind !== 'denial' ? movable([step.item as ChatItem]) : null);
  /** It ran a command that went on in the background. */
  let background = $derived(
    agent?.backgrounded === true ||
      (call !== null &&
        session?.parts.activity.taskOf(null, call.key)?.background === true &&
        call.phase === 'running'),
  );

  /** What an agent does now: its last call or thought. */
  let doing = $derived.by(() => {
    if (!agent || agent.phase !== 'running') return null;
    const last = agent.children.findLast((c) => c.kind === 'tool' || c.kind === 'thinking');
    if (last?.kind === 'tool') {
      const view = callView(last, cwd);
      return { word: t(view.verb), target: view.target };
    }
    return { word: t(last?.kind === 'thinking' ? 'live.thinking' : 'live.working'), target: '' };
  });
  let report = $derived.by(() => {
    if (!agent || agent.phase === 'running') return '';
    return (agent.summary ?? agent.result?.text ?? '').trim();
  });

  function openAgent(): void {
    if (!agent) return;
    const key = agent.taskId ?? agent.key;
    if (onAgent) onAgent(key);
    else if (paths) ui.openAgents(paths.chatId, [key]);
  }

  // ---- An edit's change ----

  let diffRows = $derived.by((): DiffLine[] => {
    if (body.kind !== 'diff' || !call) return [];
    const hunks = patchOf(call.result?.structured);
    if (hunks) return patchLines(hunks);
    return (call.diffs ?? []).flatMap((d) => proposedLines(foldContext(d.lines), d.lines, new Set(), t));
  });
  let hunked = $derived(body.kind === 'diff' && call !== null && patchOf(call.result?.structured) !== null);
  const DIFF_ROWS = 12;
  let diffShown = $derived(open ? diffRows : diffRows.slice(0, DIFF_ROWS));
  let diffCut = $derived(diffRows.length - diffShown.length);

  /** What waits for "Show all", in words. */
  let more = $derived.by(() => {
    const cut = body.kind === 'diff' ? diffCut : 'cut' in body ? body.cut : 0;
    if (cut <= 0) return '';
    return t(cut === 1 ? 'work.moreLines.one' : 'work.moreLines', { count: cut });
  });
  let shrinks = $derived(
    open && onToggle !== undefined && (body.kind === 'diff' ? diffRows.length > DIFF_ROWS : true),
  );

  let output = $derived(body.kind === 'terminal' ? body.output.join('\n') : '');

  // What a call returned besides its text: pictures, a PDF's pages, a server's links, a commit.
  let images = $derived(call && !call.denial ? (call.result?.images ?? []) : []);
  let read = $derived(call?.toolKind === 'read' ? readFacts(call.result?.structured) : null);
  let pdf = $derived(read && (read.type === 'pdf' || read.type === 'parts') ? read : null);
  let resources = $derived(call ? resourceLinks(call.result?.structured) : []);
  let git = $derived(call && !call.denial ? gitChips(call.result?.structured) : []);
  let shell = $derived(call?.toolKind === 'bash' ? shellFacts(call.result?.structured) : null);
</script>

<section
  class={cn(
    'min-w-0 overflow-hidden rounded-lg border surface-card',
    red ? 'border-error' : waits ? 'border-attention-fill' : 'border-line-strong',
  )}
  aria-labelledby="{id}-name {id}-target"
  data-tool-window={kind}
  data-step={step.kind === 'call' ? step.item.toolKind : step.kind}
  data-mark={mark}
>
  <header
    class={cn(
      'relative flex h-[34px] min-w-0 items-center gap-2 overflow-hidden pr-1.5 pl-3 whitespace-nowrap',
      'border-b border-line last:border-b-0',
      red ? 'bg-error-soft' : waits ? 'bg-attention-soft' : 'bg-control',
    )}
  >
    <span
      class={cn(
        'grid size-4 shrink-0 place-items-center',
        red ? 'text-error' : waits ? 'text-attention' : 'text-muted',
      )}
    >
      {#if mark === 'working'}<Spinner />{:else}<Icon size={16} />{/if}
    </span>
    <span id="{id}-name" class="shrink-0 text-row font-medium text-fg">{name}</span>
    {#if address}
      <span
        class="inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md border border-line surface-ground pr-[11px] pl-[9px] text-label text-faint"
      >
        <Lock size={12} class="shrink-0" />
        <span class="min-w-0 truncate"><span class="text-fg">{address.host}</span>{address.rest}</span>
      </span>
    {/if}
    {#if target}
      <Tip text={words.title && words.title !== target ? words.title : ''}>
        {#snippet children({ props })}
          <span
            {...props}
            id="{id}-target"
            class={cn('min-w-0 truncate text-muted', prose ? 'text-row' : 'font-mono text-caption')}
          >
            <VisibleText text={target} />
          </span>
        {/snippet}
      </Tip>
    {/if}
    {#if within}<span class="shrink-0 text-label text-faint">{within}</span>{/if}
    {#if source}
      <span class="min-w-0 shrink-[2] truncate text-label text-faint" data-window-source>
        <VisibleText text={source.text} />
      </span>
    {/if}
    <span class="min-w-1.5 flex-1"></span>
    {#if background}<Tag text={t('work.inBackground')} />{/if}
    {#if counts || time}
      <span class="flex shrink-0 items-center gap-1.5 text-label text-faint tabular-nums" data-window-meta>
        {#if counts}
          {#if counts.added}<span class="text-change-add">+{counts.added}</span>{/if}
          {#if counts.removed}<span class="text-change-del">−{counts.removed}</span>{/if}
        {/if}
        {#if time}<span data-window-time>{time}</span>{/if}
      </span>
    {/if}
    {#if linked}
      <IconButton
        icon={ArrowUpRight}
        label={t('work.openFile')}
        size="sm"
        onclick={openFile}
        data-window-open
      />
    {/if}
    {#if kind === 'terminal' && output}
      <CopyButton text={output} label={t('work.copyOutput')} size="sm" data-copy-output />
    {/if}
    {#if address}
      <IconButton
        icon={ExternalLink}
        label={t('work.openInBrowser')}
        size="sm"
        onclick={() => linkDialog.request(address?.url ?? '')}
      />
    {/if}
    {#if mark === 'working'}
      <span
        class="window-run pointer-events-none absolute bottom-0 h-0.5 w-[26%] rounded-xs bg-muted"
        aria-hidden="true"
      ></span>
    {/if}
  </header>

  {#if body.kind !== 'none' || images.length > 0 || pdf || resources.length > 0}
    <div
      class={cn('min-w-0 border-b border-line last:border-b-0', body.kind === 'terminal' && 'surface-side')}
      data-window-body={body.kind}
    >
      {#if body.kind === 'code'}
        <div class="py-1.5 font-mono text-caption leading-5 select-text">
          {#each body.lines as line (line.n)}
            <div class="flex min-w-0 pr-3">
              <span class="w-11 shrink-0 pr-3.5 text-right text-faint tabular-nums select-none">
                {line.n}
              </span>
              <span class="min-w-0 truncate whitespace-pre">{line.text}</span>
            </div>
          {/each}
        </div>
      {:else if body.kind === 'diff'}
        {#if diffShown.length > 0}
          <div class="py-1.5">
            <DiffRows
              rows={diffShown}
              label={t('work.changesOf', { path: file ?? '' })}
              gutter={hunked ? 'both' : 'none'}
            >
              {#snippet text(content)}<VisibleText text={content} />{/snippet}
            </DiffRows>
          </div>
        {/if}
      {:else if body.kind === 'terminal'}
        <pre
          class="m-0 px-3 pt-[9px] pb-2.5 font-mono text-caption wrap-anywhere whitespace-pre-wrap text-muted select-text"
          data-tool-output><span class="text-faint select-none">$ </span><span class="text-fg"
            ><VisibleText text={body.command} /></span
          >{#if output}<br /><OutputText text={output} />{/if}</pre>
      {:else if body.kind === 'hits'}
        <div class="py-1">
          {#each body.rows as row, i (i)}
            {#if row.kind === 'file'}
              <div class="flex h-7 min-w-0 items-center gap-[7px] px-3 text-row whitespace-nowrap">
                <FileCode size={14} class="shrink-0 text-faint" />
                <span class="min-w-0 shrink truncate">{baseName(row.path)}</span>
                <span class="min-w-0 flex-1 truncate text-label text-faint">
                  {relativePath(row.path, cwd).slice(0, -baseName(row.path).length).replace(/\/$/u, '')}
                </span>
                {#if row.count > 0}<span class="shrink-0 text-label text-faint tabular-nums">
                    {row.count}
                  </span>{/if}
              </div>
            {:else}
              <div class="flex min-w-0 pr-3 font-mono text-caption leading-5">
                <span class="w-11 shrink-0 pr-3.5 text-right text-faint tabular-nums">{row.line}</span>
                <span class="min-w-0 truncate whitespace-pre text-muted">{row.text}</span>
              </div>
            {/if}
          {/each}
        </div>
      {:else if body.kind === 'links'}
        <ul class="grid gap-1 px-3 py-2 text-row">
          {#each body.links as link, i (i)}
            <li class="flex min-w-0 items-baseline gap-2">
              <Pressable
                class="min-w-0 truncate text-left underline decoration-muted underline-offset-3"
                onclick={() => linkDialog.request(link.url)}
              >
                <VisibleText text={link.title} />
              </Pressable>
              <span class="shrink-0 text-label text-faint">{hostOf(link.url)}</span>
            </li>
          {/each}
        </ul>
      {:else if body.kind === 'page'}
        {#if body.lines.length > 0}
          <p class="px-3.5 py-2.5 text-row wrap-anywhere whitespace-pre-line text-muted select-text">
            <VisibleText text={body.lines.join('\n')} />
          </p>
        {/if}
      {:else if body.kind === 'todo'}
        <div class="px-3 py-2">
          {#if call}<TodoItems input={call.input} />{/if}
        </div>
      {:else if body.kind === 'agent' && agent}
        <div class="grid gap-1.5 px-3 pt-2.5 pb-2">
          <div class="flex min-w-0 items-center gap-2 text-label text-muted">
            {#if agent.agentType}<Tag text={agent.agentType} />{/if}
            {#if agentDone?.model}<span class="truncate">
                {modelName(agentDone.model) ?? agentDone.model}
              </span>{/if}
          </div>
          {#if doing}
            <div class="flex min-w-0 items-center gap-2 text-row whitespace-nowrap">
              <span class="shimmer shrink-0">{doing.word}</span>
              {#if doing.target}<span class="min-w-0 truncate font-mono text-caption text-muted">
                  {doing.target}
                </span>{/if}
            </div>
          {:else if report}
            <div class="line-clamp-4 text-row"><Markdown text={report} class="md-muted" /></div>
          {:else if agent.error}
            <p class="text-row wrap-anywhere text-error"><VisibleText text={agent.error} /></p>
          {/if}
        </div>
      {:else if body.kind === 'text'}
        <div class="grid gap-1 px-3 py-2">
          {#each body.args as [k, v] (k)}
            <div class="flex min-w-0 gap-2.5 font-mono text-caption leading-5">
              <span class="shrink-0 text-faint">{k}</span><span class="min-w-0 truncate text-muted">{v}</span>
            </div>
          {/each}
          {#if body.lines.length > 0}
            <pre
              class={cn(
                'm-0 font-mono text-caption leading-5 wrap-anywhere whitespace-pre-wrap select-text',
                red ? 'text-error' : 'text-muted',
              )}
              data-tool-output><OutputText text={body.lines.join('\n')} /></pre>
          {/if}
        </div>
      {/if}
      {#if pdf && file}
        <div class="px-3 py-2">
          {#await import('./cards/PdfCard.svelte') then m}<m.default
              facts={pdf}
              path={file}
              {images}
            />{/await}
        </div>
      {:else if images.length > 0}
        <div class="px-3 py-2">
          {#await import('./cards/ImageStrip.svelte') then m}<m.default {images} />{/await}
        </div>
      {/if}
      {#if resources.length > 0}
        <div class="px-3 py-2">
          {#await import('./cards/ResourceLinks.svelte') then m}<m.default links={resources} />{/await}
        </div>
      {/if}
      {#if open && call?.result?.truncated}
        <p class="border-t border-line px-3 py-1.5 text-label text-muted">
          {t('work.outputCut', { size: formatBytes(call.result.bytes) })}
        </p>
      {/if}
      {#if (more || shrinks) && onToggle}
        <Pressable
          class="flex h-7 w-full items-center gap-1.5 px-3 text-left text-label text-muted over:bg-hover over:text-fg"
          aria-expanded={open}
          onclick={onToggle}
          data-window-more
        >
          {#if open}<ChevronUp size={14} class="text-faint" />{t('work.showLess')}{:else}<ChevronDown
              size={14}
              class="text-faint"
            />{more}{/if}
        </Pressable>
      {/if}
    </div>
  {/if}

  {#snippet status()}
    {#if mark === 'working' && !agent}
      <span class="shimmer text-label">{t(call ? callView(call, cwd).verb : 'live.working')}</span>
      <span class="min-w-1.5 flex-1"></span>
      {#if session && moves}<MoveToBackground {session} call={moves} />{/if}
    {:else if waits}
      <StateMark state="needsYou" label={t('work.waits')} />
      <span class="text-attention">{t('work.waits')}</span>
      <span class="min-w-0 truncate">{t('work.answerBelow')}</span>
    {:else if mark === 'denied'}
      <Ban size={14} class="shrink-0 text-error" />
      <span class="shrink-0 text-error">{t(denial ? denialLabel(denial) : 'work.denied')}</span>
      {#if why}<span class="min-w-0 truncate text-muted italic">“<VisibleText text={why} />”</span>{/if}
      {#if denial?.hiddenCharacters}<span class="shrink-0 text-attention">{t('work.deniedHidden')}</span>{/if}
    {:else if mark === 'stopped'}
      <span class="text-muted">{t('line.stopped')}</span>
    {:else if kind === 'terminal' && call && call.phase !== 'running'}
      <span
        class={cn(
          'inline-flex h-5 shrink-0 items-center gap-1 rounded-xs px-[7px] text-caption',
          code === null && call.phase === 'done' ? 'bg-ok-soft text-ok' : 'bg-error-soft text-error',
        )}
        data-exit={code ?? (call.phase === 'done' ? 0 : 'failed')}
      >
        {#if code === null && call.phase === 'done'}<Check size={12} />{t('work.exit', { code: 0 })}{:else}<X
            size={12}
          />{code === null ? t('ui.mark.failed') : t('work.exit', { code })}{/if}
      </span>
      {#if formatTook(stepTook(step))}<span>{formatTook(stepTook(step))}</span>{/if}
      {#if shell?.interrupted}<span class="text-attention">{t('work.shell.interrupted')}</span>{/if}
      {#if git.length > 0}<GitChips chips={git} />{/if}
    {:else if mark === 'failed'}
      <CircleX size={14} class="shrink-0 text-error" />
      <span class="text-error">{t('ui.mark.failed')}</span>
    {:else if agent}
      {#if agent.phase === 'done'}<CircleCheck size={14} class="shrink-0 text-ok" />{/if}
      <span class="min-w-0 truncate">
        {[
          agent.phase === 'done' ? t('work.taskDone') : '',
          (agentDone?.tools ?? agent.toolCount)
            ? t((agentDone?.tools ?? agent.toolCount) === 1 ? 'work.tools.one' : 'work.tools', {
                count: agentDone?.tools ?? agent.toolCount,
              })
            : '',
          agentDone?.tokens ? t('work.tokens', { tokens: tokenCount(agentDone.tokens) }) : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
    {:else if read?.type === 'unchanged' || read?.type === 'notebook'}
      <span>
        {read.type === 'unchanged'
          ? t('work.read.unchanged')
          : t('work.read.notebook', { count: read.cells ?? 0 })}
      </span>
    {:else if range}
      <span>
        {t(range.total === null ? 'work.readLines' : 'work.readLinesOf', {
          from: range.from,
          to: range.to,
          total: range.total ?? 0,
        })}
      </span>
      {#if range.total}
        <span class="relative inline-block h-1 w-10 shrink-0 rounded-xs bg-line-strong" aria-hidden="true">
          <i
            class="absolute inset-y-0 min-w-[3px] rounded-xs bg-muted"
            style:left="{((range.from - 1) / range.total) * 100}%"
            style:width="{((range.to - range.from + 1) / range.total) * 100}%"
          ></i>
        </span>
      {/if}
    {:else if answer}
      <ShieldCheck size={14} class="shrink-0" />
      <span>{t(answer === 'allowOnce' ? 'work.allowedOnce' : 'work.allowedAlways')}</span>
    {:else if facts.length > 0}
      <span class="min-w-0 truncate">{facts.join(' · ')}</span>
    {/if}
    {#if agent}
      <span class="min-w-1.5 flex-1"></span>
      {#if session && moves && agent.phase === 'running'}<MoveToBackground {session} call={moves} />{/if}
      <Pressable
        class="-mr-0.5 inline-flex h-[26px] shrink-0 items-center gap-1 rounded-sm px-2 text-label text-muted over:bg-hover over:text-fg"
        onclick={openAgent}
        data-window-agent
      >
        {t('work.taskOpen')}<ArrowUpRight size={14} />
      </Pressable>
    {/if}
  {/snippet}
  {#if mark === 'working' || waits || mark === 'denied' || mark === 'stopped' || mark === 'failed' || agent || range || answer || facts.length > 0 || read?.type === 'unchanged' || read?.type === 'notebook' || (kind === 'terminal' && call && call.phase !== 'running')}
    <footer
      class="flex min-h-[30px] min-w-0 items-center gap-2 pr-1.5 pl-3 text-label whitespace-nowrap text-faint tabular-nums"
      data-window-status
    >
      {@render status()}
    </footer>
  {/if}
</section>

<style>
  /* The bar that moves under the title of a window that runs. */
  .window-run {
    left: -26%;
    animation: window-run 1.8s ease-in-out infinite;
  }
  @keyframes window-run {
    from {
      left: -26%;
    }
    to {
      left: 100%;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .window-run {
      animation: none;
      left: 0;
      width: 100%;
      opacity: 0.4;
    }
  }
</style>
