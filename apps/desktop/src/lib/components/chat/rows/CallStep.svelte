<script lang="ts">
  // A step of a turn's work on its line (chat/steps.ts says what it says): the sign of its kind on the
  // line, its verb and what it acted on, the server or the kind of agent it went to, and at the right
  // what came of it ("212 lines", "+4 −1", "42s", an agent's time and its Open). Those figures, an
  // agent's Open and the chevron show under the pointer and while the keys are in the row, over the
  // end of its words, which fade out before them where they reach that far; at rest they take no
  // room and are clipped away, so nothing in the line moves or is cut again as the pointer comes;
  // the toggle's name says the figures, a screen reader reads them, the keys reach Open. What needs
  // the eye stands at rest, after them: who denied it, that it waits, stopped or was interrupted, the
  // commits and pushes it made, and Run in background while a command or an agent runs. A step that
  // went well has no mark of its own; one that failed has a red sign that says so (opened, its body
  // says why: a command's exit code), one that was denied a red sign, one that waits for the user's
  // answer an amber mark. While it runs a spinner stands for its sign. The whole row opens it in
  // place: under it, right of the line, what it did (StepBody). A file it names opens from the arrow
  // that shows with its figures; where a server or an agent comes from is in its tooltip.
  import {
    FADE_PX,
    fadeUnder,
    IconButton,
    Pressable,
    Spinner,
    StateMark,
    Tag,
    Tip,
  } from '@monolith/design-system';
  import { ArrowUpRight, ChevronRight, CircleX, ShieldX } from '@monolith/design-system/icons';
  import { ticking } from '$lib/agents/clock.svelte';
  import { agentFacts, gitChips, readFacts, shellFacts } from '$lib/chat/cards';
  import { bodyKind, bodyOf, hasBody } from '$lib/chat/bodies';
  import { formatBytes } from '$lib/chat/composer';
  import { formatClock, formatSpan, formatTook } from '$lib/chat/format';
  import { movable } from '$lib/chat/live';
  import {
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
  import { cn } from '@monolith/design-system/utils';
  import VisibleCut from '../../cards/VisibleCut.svelte';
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
  // A task by its subject, as the chat's TaskCreate named it.
  let words = $derived(stepWords(step, t, cwd, (id) => session?.timeline.taskSubject(id) ?? null));
  let Icon = $derived(stepIcon(step));
  /** It names a file by its path: the path gives way before the file's name. */
  let filed = $derived(call !== null && ['read', 'edit', 'write'].includes(call.toolKind));
  let red = $derived(mark === 'failed' || mark === 'denied');

  /** Words, not code: an agent's task, a message, a host, what was planned. */
  let prose = $derived(
    step.kind === 'agent' ||
      step.kind === 'page' ||
      kind === 'plan' ||
      (call !== null && ['message', 'schedule', 'notify', 'workflow', 'checklist'].includes(call.toolKind)),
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
  /**
   * Its tooltip: where a server or an agent comes from, never the whole of what it acted on (a
   * command, a script can fill the screen): opened, the step shows that.
   */
  let tip = $derived(source?.from ?? '');

  // ---- What came of it ----

  let counts = $derived(stepCounts(step));
  let since = $derived(stepSince(step));
  const clock = ticking(() => since !== null);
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
  /** A workflow's run that did not end well says so at rest; running or done, it is a figure. */
  let runBad = $derived(run !== null && (run.status === 'failed' || run.status === 'stopped'));
  let facts = $derived.by(() => {
    const out = stepFacts(step, t, cwd);
    if (read?.type === 'unchanged') out.push(t('work.read.unchanged'));
    if (read?.type === 'notebook') out.push(t('work.read.notebook', { count: read.cells ?? 0 }));
    if (run && !runBad && RUN[run.status]) out.push(t(RUN[run.status] as MessageKey));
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
  /** It has something to say at rest, right of its figures. */
  let says = $derived(
    git.length > 0 ||
      runBad ||
      mark === 'waits' ||
      mark === 'denied' ||
      mark === 'stopped' ||
      shell?.interrupted === true,
  );
  /**
   * What shows under the pointer and while the keys brought the focus into the row (a touch screen
   * shows it): its figures, an agent's Open, the chevron and the arrow to the file it names. It stands
   * over the end of the line's words, out of the line, so nothing in it moves or is cut again as it
   * comes; at rest it is clipped away whole (never only made clear, which would draw it in a layer of
   * its own over a spinner), still read out and reached by the keys. A click that opens the row does
   * not leave it standing. Its buttons stand over the row's press (`relative`); its words are under
   * it, so a click on them opens the row.
   */
  const REVEAL =
    '[clip-path:inset(50%)] group-hover/step:[clip-path:none] keys:group-focus-within/step:[clip-path:none] pointer-coarse:[clip-path:none]';
  /**
   * The line's words while that shows over their end: they fade out before it, unless they end
   * before the fade starts (`data-over-clear`, as the pointer or the keys come to the row): then they
   * stay as sharp as at rest.
   */
  const FADE =
    'not-data-over-clear:group-hover/step:fade-under not-data-over-clear:keys:group-focus-within/step:fade-under pointer-coarse:fade-under';
  const fades = fadeUnder((row) => {
    const mark = row.querySelector<HTMLElement>('[data-step-words]');
    if (!mark) return null;
    return {
      mark,
      limit: mark.getBoundingClientRect().right - FADE_PX,
      over: row.querySelector('[data-step-over]'),
    };
  });

  // ---- What it opens ----

  // The file it names opens from its arrow, once the core found it in the chat's folders. Asked of
  // the core only on the click: a long chat mounts many rows while it scrolls. What the chat already
  // knows to be no file of its folders has no arrow.
  let named = $derived(paths ? stepFile(step) : null);
  let known = $derived(paths && named ? paths.peek(named.path) : undefined);
  let linked = $derived(named !== null && known !== null && !(known?.isDir ?? false));
  /** It has something to show under the pointer: the words fade only where something stands. */
  let figured = $derived(
    linked ||
      agent !== null ||
      (opens && onToggle !== undefined) ||
      Boolean(counts) ||
      facts.length > 0 ||
      (Boolean(answer) && mark !== 'denied') ||
      Boolean(time),
  );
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
  <!-- What the pointer lights and presses starts after the sign: the line and the sign stay as they
       are. What opens under the row starts where its words do. -->
  <div
    class="group/step @container/step relative flex min-h-row min-w-0 items-center gap-icon pr-1.5 text-row whitespace-nowrap"
    data-step-row
    {@attach figured && fades}
  >
    {#if opens && onToggle}
      <Tip text={tip} lines>
        {#snippet children({ props })}
          <Pressable
            {...props}
            inset
            class="absolute inset-y-0 right-0 left-5 rounded-sm group-hover/step:bg-hover down:veil-pressed"
            aria-labelledby="{id}-words {id}-facts {id}-says"
            aria-expanded={open}
            onclick={onToggle}
            data-step-toggle
          />
        {/snippet}
      </Tip>
    {/if}
    <!-- A failure is said by its sign alone: a screen reader hears it by its name. -->
    <span
      class={cn('grid size-4 shrink-0 place-items-center', red ? 'text-error' : 'text-faint')}
      role={mark === 'failed' ? 'img' : undefined}
      aria-label={mark === 'failed' ? t('ui.mark.failed') : undefined}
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
    <!-- The line's room: its words, as wide as it is (`@container`: their 100cqw is the room's width,
         not their cell's), and over their end what shows under the pointer and the keys, before what
         stands at rest. While the row opens, a click on the words is the row's: their cell takes
         none, as it stands over the row's press while it fades them. -->
    <span class="@container grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center">
      <span
        class={cn(
          'col-start-1 row-start-1 flex min-w-0 items-center self-stretch',
          figured && FADE,
          opens && onToggle && 'pointer-events-none',
        )}
        data-step-words
      >
        <span class="flex w-[100cqw] shrink-0 items-center gap-2.5">
          <Tip text={opens && onToggle ? '' : tip} lines>
            {#snippet children({ props })}
              <span {...props} id="{id}-words" class="flex min-w-0 items-baseline gap-2.5">
                <span class={cn('shrink-0', mark === 'working' ? 'shimmer' : 'text-fg')}>{words.word}</span>
                {#if words.target}
                  <VisibleCut
                    text={words.target}
                    at={filed ? 'start' : 'end'}
                    class={cn('text-muted', !prose && 'font-mono text-caption')}
                    data-step-target
                  />
                {/if}
                {#if source}
                  <VisibleCut
                    text={source.text}
                    class="shrink-[2] text-label text-faint @max-[420px]/step:hidden"
                    data-step-source
                  />
                {/if}
              </span>
            {/snippet}
          </Tip>
          <span class="min-w-1.5 flex-1"></span>
        </span>
      </span>
      <span class={cn('col-start-2 row-start-1 flex items-center gap-2.5', REVEAL)} data-step-over>
        <!-- The arrow to the file it names, then the facts right before the chevron. -->
        {#if linked}
          <span class="relative -mr-1.5 flex shrink-0">
            <IconButton
              icon={ArrowUpRight}
              label={t('work.openFile')}
              size="sm"
              onclick={openFile}
              data-step-file
            />
          </span>
        {/if}
        <span
          id="{id}-facts"
          class="flex shrink-0 items-center gap-2.5 text-label text-faint tabular-nums"
          data-step-facts
        >
          {#if counts}
            <span class="flex items-center gap-1">
              {#if counts.added}<span class="text-change-add">+{counts.added}</span>{/if}
              {#if counts.removed}<span class="text-change-del">−{counts.removed}</span>{/if}
            </span>
          {/if}
          {#each facts as fact (fact)}<span>{fact}</span>{/each}
          {#if answer && mark !== 'denied'}
            <span class="text-muted" data-step-answer={answer}>
              {t(answer === 'allowOnce' ? 'work.allowedOnce' : 'work.allowedAlways')}
            </span>
          {/if}
          {#if time}<span data-step-time>{time}</span>{/if}
        </span>
        {#if agent}
          <Pressable
            class="relative -mr-1 inline-flex h-control-sm shrink-0 items-center gap-1 rounded-sm px-2 text-label text-muted over:bg-hover over:text-fg"
            onclick={openAgent}
            data-step-agent
          >
            <span class="@max-[420px]/step:sr-only">{t('work.taskOpen')}</span><ArrowUpRight size={14} />
          </Pressable>
        {/if}
        {#if opens && onToggle}
          <span class="flex shrink-0 text-faint" data-step-chevron>
            <ChevronRight size={14} class="chevron-turn" data-open={open || undefined} />
          </span>
        {/if}
      </span>
    </span>
    <!-- Where the row is narrow (the Agents panel) its body says it. -->
    {#if background}<span class="shrink-0 @max-[480px]/step:hidden">
        <Tag text={t('work.inBackground')} />
      </span>{/if}
    {#if says}
      <span id="{id}-says" class="flex shrink-0 items-center gap-2.5 text-label text-faint" data-step-says>
        {#if git.length > 0}<GitChips chips={git} />{/if}
        {#if run && runBad}<span class="text-muted">{t(RUN[run.status] as MessageKey)}</span>{/if}
        {#if mark === 'waits'}
          <span class="text-attention">{t('work.waits')}</span>
        {:else if mark === 'denied'}
          <span class="text-error">{t(denial ? denialLabel(denial) : 'work.denied')}</span>
        {:else if mark === 'stopped'}
          <span class="text-muted">{t('line.stopped')}</span>
        {/if}
        {#if shell?.interrupted}<span class="text-attention">{t('work.shell.interrupted')}</span>{/if}
      </span>
    {/if}
    {#if session && moves && mark === 'working'}
      <span class="relative"><MoveToBackground {session} call={moves} /></span>
    {/if}
  </div>
  {#if open && opens}
    <div class="mt-1.5 mb-1.5 ml-[calc(--spacing(4)+var(--space-icon))]" data-step-opened>
      <StepBody {step} {cwd} {whole} {onWhole} {why} />
    </div>
  {/if}
</StepLine>
