<script lang="ts">
  // A step of a turn's work on its line (chat/steps.ts says what it says): the sign of its kind on the
  // line, its verb and what it acted on, the server or the kind of agent it went to, and at the right
  // what came of it ("212 lines", "+4 −1", "exit 0 · 42s", an agent's time and its Open). While it runs
  // a spinner stands for its sign and its clock counts, with Run in background for a command or an
  // agent; one that failed or was denied has a red sign and says so in red, one that waits for the
  // user's answer an amber mark. The whole row opens it in place: under it, right of the line, what it
  // did (StepBody). A file it names opens from the arrow at its right; where a server or an agent
  // comes from is in its tooltip.
  import { IconButton, Pressable, Spinner, StateMark, Tag, Tip } from '$lib/components/ui';
  import {
    ArrowUpRight,
    Check,
    ChevronDown,
    ChevronRight,
    CircleCheck,
    CircleX,
    ShieldX,
    X,
  } from '$lib/components/ui/icons';
  import { ticking } from '$lib/agents/clock.svelte';
  import { agentFacts, gitChips, readFacts, shellFacts } from '$lib/chat/cards';
  import { bodyKind, bodyOf, hasBody } from '$lib/chat/bodies';
  import { formatBytes } from '$lib/chat/composer';
  import { formatClock, formatSpan, formatTook } from '$lib/chat/format';
  import { movable } from '$lib/chat/live';
  import {
    exitCode,
    stepAnswer,
    stepCounts,
    stepFacts,
    stepFile,
    stepMark,
    stepSince,
    stepTook,
    stepWords,
    type Step,
  } from '$lib/chat/steps';
  import type { ChatItem } from '$lib/chat/timeline.svelte';
  import { denialLabel, mcpServerName } from '$lib/chat/tools';
  import { agentChip, serverChip } from '$lib/extensions/chips';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import VisibleText from '../../cards/VisibleText.svelte';
  import { chatPaths, clickOptions } from '../paths';
  import GitChips from './cards/GitChips.svelte';
  import MoveToBackground from './MoveToBackground.svelte';
  import { rowSources } from './sources';
  import StepBody from './StepBody.svelte';
  import StepLine from './StepLine.svelte';
  import { stepIcon } from './stepIcon';

  interface Props {
    step: Step;
    /** Where it stands on its line. */
    first: boolean;
    last: boolean;
    cwd: string | null;
    /** Its body shows under it. */
    open?: boolean;
    /** That body's long content is shown whole. */
    whole?: boolean;
    onToggle?: () => void;
    onWhole?: () => void;
    /** The chat that runs it: "Run in background" on a command or an agent that runs. */
    session?: LiveSession | undefined;
    /** Where an agent's Open goes (the Agents panel's own view); else the panel opens on it. */
    onAgent?: (key: string) => void;
  }

  let {
    step,
    first,
    last,
    cwd,
    open = false,
    whole = false,
    onToggle,
    onWhole,
    session,
    onAgent,
  }: Props = $props();
  const t = i18n.t;
  const id = $props.id();
  const paths = chatPaths();
  const sources = rowSources();

  let kind = $derived(bodyKind(step));
  let call = $derived(step.kind === 'call' ? step.item : null);
  let agent = $derived(step.kind === 'agent' ? step.item : null);
  let card = $derived(call ? sessions.cardForTool(call.key) : undefined);
  let mark = $derived(stepMark(step, card));
  let answer = $derived(stepAnswer(card));
  let words = $derived.by(() => {
    const said = stepWords(step, t, cwd);
    // A checklist says how far it is: "Planned 2 of 4 done".
    const body = kind === 'plan' ? bodyOf(step, false) : null;
    if (body?.kind !== 'todo') return said;
    const done = body.todos.filter((todo) => todo.status === 'completed').length;
    return { ...said, target: t('work.planDone', { done, count: body.todos.length }) };
  });
  let Icon = $derived(stepIcon(step));
  let red = $derived(mark === 'failed' || mark === 'denied');

  /** Words, not code: an agent's task, a message, a host, how far a checklist is. */
  let prose = $derived(
    step.kind === 'agent' ||
      step.kind === 'page' ||
      kind === 'plan' ||
      (call !== null && ['message', 'schedule', 'notify', 'workflow'].includes(call.toolKind)),
  );

  // The server or the kind of agent it went to, and where that comes from (for the tooltip).
  let source = $derived.by((): { text: string; from: string } | null => {
    const from = (label: { key: MessageKey; name?: string } | null) =>
      label ? t(label.key, { name: label.name ?? '' }) : '';
    if (agent) {
      const chip = agentChip(agent.agentType, sources?.report() ?? null);
      return chip.name ? { text: chip.name, from: from(chip.from) } : null;
    }
    if (call?.toolKind === 'mcp') {
      const server = mcpServerName(call.name, call.mcpServer);
      if (!server) return null;
      const chip = serverChip(server, sources?.servers() ?? []);
      return { text: chip.name, from: from(chip.source) };
    }
    return null;
  });
  /** What the row shows only a part of: the whole target, where a server or an agent comes from. */
  let tip = $derived(
    [words.title && words.title !== words.target ? words.title : '', source?.from ?? '']
      .filter(Boolean)
      .join('\n'),
  );

  // ---- What came of it ----

  let counts = $derived(stepCounts(step));
  let since = $derived(stepSince(step));
  const clock = ticking(() => since !== null);
  let code = $derived(call ? exitCode(call) : null);
  let terminal = $derived(
    kind === 'terminal' && call !== null && call.phase !== 'running' && mark !== 'denied',
  );
  let agentDone = $derived(agent ? agentFacts(agent.result?.structured) : null);
  let time = $derived.by(() => {
    if (since !== null) return formatSpan(clock.now - since);
    if (call?.provisional && call.phase === 'running')
      return call.inputBytes > 0 ? formatBytes(call.inputBytes) : '';
    if (agent) return agent.phase === 'running' ? '' : formatTook(agentDone?.durationMs ?? null);
    if (['read', 'edit', 'write', 'search', 'files', 'plan'].includes(kind)) return '';
    return formatTook(stepTook(step));
  });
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
  let read = $derived(call?.toolKind === 'read' ? readFacts(call.result?.structured) : null);
  let facts = $derived.by(() => {
    const out = stepFacts(step, t, cwd);
    if (read?.type === 'unchanged') out.push(t('work.read.unchanged'));
    if (read?.type === 'notebook') out.push(t('work.read.notebook', { count: read.cells ?? 0 }));
    if (run && RUN[run.status]) out.push(t(RUN[run.status] as MessageKey));
    if (job && job.nextFireAt !== null) out.push(t('work.next', { time: formatClock(job.nextFireAt) }));
    return out;
  });
  let git = $derived(call && !call.denial ? gitChips(call.result?.structured) : []);
  let shell = $derived(call?.toolKind === 'bash' ? shellFacts(call.result?.structured) : null);
  let denial = $derived(step.kind === 'denial' ? step.item.denial : (call?.denial ?? null));
  /** Why it was denied, in the user's words or the CLI's. */
  let why = $derived.by(() => {
    const record = card?.record?.kind === 'permission' ? card.record : null;
    return record?.note || denial?.reason || denial?.message || '';
  });
  let moves = $derived(session && step.kind !== 'denial' ? movable([step.item as ChatItem]) : null);
  /** It went on in the background. */
  let background = $derived(
    agent?.backgrounded === true ||
      (call !== null &&
        session?.parts.activity.taskOf(null, call.key)?.background === true &&
        call.phase === 'running'),
  );

  let opens = $derived(hasBody(step, bodyOf(step, false)) || why !== '' || denial?.hiddenCharacters === true);

  // ---- What it opens ----

  // The file it names opens from its arrow, once the core found it in the chat's folders. Asked of
  // the core only on the click: a long chat mounts many rows while it scrolls. What the chat already
  // knows to be no file of its folders has no arrow.
  let named = $derived(paths ? stepFile(step) : null);
  let known = $derived(paths && named ? paths.peek(named.path) : undefined);
  let linked = $derived(named !== null && known !== null && !(known?.isDir ?? false));
  async function openFile(event: MouseEvent): Promise<void> {
    if (!paths || !named) return;
    const options = { ...clickOptions(event), find: named.find };
    const found = known ?? (await paths.resolve(named.path));
    if (found && !found.isDir) paths.open(found, named.line, options);
  }

  function openAgent(): void {
    if (!agent) return;
    const key = agent.taskId ?? agent.key;
    if (onAgent) onAgent(key);
    else if (paths) ui.openAgents(paths.chatId, [key]);
  }
</script>

<StepLine {first} {last} data-step={step.kind === 'call' ? step.item.toolKind : step.kind} data-mark={mark}>
  <div
    class={cn(
      'group/step @container/step relative -mx-1.5 flex min-h-[30px] min-w-0 items-center gap-2.5 rounded-sm px-1.5 text-row whitespace-nowrap',
      opens && onToggle && 'hover:bg-hover',
    )}
    data-step-row
  >
    {#if opens && onToggle}
      <Tip text={tip} lines>
        {#snippet children({ props })}
          <Pressable
            {...props}
            inset
            class="absolute inset-0 rounded-sm"
            aria-labelledby="{id}-words"
            aria-expanded={open}
            onclick={onToggle}
            data-step-toggle
          />
        {/snippet}
      </Tip>
    {/if}
    <span
      class={cn('grid size-4 shrink-0 place-items-center', red ? 'text-error' : 'text-faint')}
      data-step-sign
    >
      {#if mark === 'working'}
        <Spinner />
      {:else if mark === 'waits'}
        <StateMark state="needsYou" label={t('work.waits')} />
      {:else if mark === 'failed'}
        <CircleX size={16} />
      {:else if mark === 'denied'}
        <ShieldX size={16} />
      {:else}
        <Icon size={16} />
      {/if}
    </span>
    <Tip text={opens && onToggle ? '' : tip} lines>
      {#snippet children({ props })}
        <span {...props} id="{id}-words" class="flex min-w-0 items-center gap-2.5">
          <span class={cn('shrink-0', mark === 'working' ? 'shimmer' : 'text-fg')}>{words.word}</span>
          {#if words.target}
            <span
              class={cn('min-w-0 truncate text-muted', !prose && 'font-mono text-caption')}
              data-step-target
            >
              <VisibleText text={words.target} />
            </span>
          {/if}
          {#if source}
            <span
              class="min-w-0 shrink-[2] truncate text-label text-faint @max-[420px]/step:hidden"
              data-step-source
            >
              <VisibleText text={source.text} />
            </span>
          {/if}
        </span>
      {/snippet}
    </Tip>
    <span class="min-w-1.5 flex-1"></span>
    <!-- Where the row is narrow (the Agents panel) its body says it. -->
    {#if background}<span class="shrink-0 @max-[480px]/step:hidden">
        <Tag text={t('work.inBackground')} />
      </span>{/if}
    <span class="flex shrink-0 items-center gap-2.5 text-label text-faint tabular-nums" data-step-facts>
      {#if counts}
        <span class="flex items-center gap-1">
          {#if counts.added}<span class="text-change-add">+{counts.added}</span>{/if}
          {#if counts.removed}<span class="text-change-del">−{counts.removed}</span>{/if}
        </span>
      {/if}
      {#each facts as fact (fact)}<span>{fact}</span>{/each}
      {#if git.length > 0}<GitChips chips={git} />{/if}
      {#if answer && mark !== 'denied'}
        <span class="text-muted" data-step-answer={answer}>
          {t(answer === 'allowOnce' ? 'work.allowedOnce' : 'work.allowedAlways')}
        </span>
      {/if}
      {#if mark === 'waits'}
        <span class="text-attention">{t('work.waits')}</span>
      {:else if mark === 'denied'}
        <span class="text-error">{t(denial ? denialLabel(denial) : 'work.denied')}</span>
      {:else if mark === 'stopped'}
        <span class="text-muted">{t('line.stopped')}</span>
      {:else if mark === 'failed' && !terminal}
        <span class="text-error">{t('ui.mark.failed')}</span>
      {/if}
      {#if terminal && call}
        <span
          class={cn(
            'inline-flex h-5 items-center gap-1 rounded-xs px-[7px] text-caption',
            code === null && call.phase === 'done' ? 'bg-ok-soft text-ok' : 'bg-error-soft text-error',
          )}
          data-exit={code ?? (call.phase === 'done' ? 0 : 'failed')}
        >
          {#if code === null && call.phase === 'done'}<Check size={12} />{t('work.exit', {
              code: 0,
            })}{:else}<X size={12} />{code === null ? t('ui.mark.failed') : t('work.exit', { code })}{/if}
        </span>
      {/if}
      {#if shell?.interrupted}<span class="text-attention">{t('work.shell.interrupted')}</span>{/if}
      {#if time}
        <span class="flex items-center gap-1.5" data-step-time>
          {#if agent?.phase === 'done'}<CircleCheck size={14} class="text-ok" />{/if}
          {time}
        </span>
      {/if}
    </span>
    {#if linked}
      <span class="relative opacity-0 group-hover/step:opacity-100 focus-within:opacity-100">
        <IconButton
          icon={ArrowUpRight}
          label={t('work.openFile')}
          size="sm"
          onclick={openFile}
          data-step-file
        />
      </span>
    {/if}
    {#if session && moves && mark === 'working'}
      <span class="relative"><MoveToBackground {session} call={moves} /></span>
    {/if}
    {#if agent}
      <Pressable
        class="relative -mr-1 inline-flex h-[26px] shrink-0 items-center gap-1 rounded-sm px-2 text-label text-muted over:bg-hover over:text-fg"
        onclick={openAgent}
        data-step-agent
      >
        <span class="@max-[420px]/step:sr-only">{t('work.taskOpen')}</span><ArrowUpRight size={14} />
      </Pressable>
    {/if}
    {#if opens && onToggle}
      {#if open}<ChevronDown size={14} class="shrink-0 text-faint" />{:else}<ChevronRight
          size={14}
          class="shrink-0 text-faint"
        />{/if}
    {/if}
  </div>
  {#if open && opens}
    <div class="mt-0.5 mb-1.5 ml-[26px]">
      <StepBody {step} {cwd} {whole} {onWhole} {why} />
    </div>
  {/if}
</StepLine>
