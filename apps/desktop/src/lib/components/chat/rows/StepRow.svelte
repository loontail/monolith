<script lang="ts">
  // One step of opened work, on the line the steps of a stretch stand on: the sign of its kind on
  // the line (red when it failed or was denied, a spinner while it runs), what it did and to what,
  // and at the right what came of it ("42s", "exit 1"). When it began is in its tooltip. The whole
  // row opens it; a file it names is a link of its own. A call of an opened group stands beside the
  // line, under the group.
  import { fullText, Spinner, StateMark, Tip } from '$lib/components/ui';
  import { ChevronDown, ChevronRight, CircleX, ShieldX } from '$lib/components/ui/icons';
  import { ticking } from '$lib/agents/clock.svelte';
  import { agentChip, serverChip, skillChip } from '$lib/extensions/chips';
  import { formatClock, formatSpan, formatTook } from '$lib/chat/format';
  import { gitChips } from '$lib/chat/cards';
  import {
    exitCode,
    stepAnswer,
    stepCounts,
    stepFacts,
    stepFile,
    stepMark,
    stepOpens,
    stepSince,
    stepTook,
    stepWords,
    type Step,
  } from '$lib/chat/steps';
  import { denialLabel, mcpServerName } from '$lib/chat/tools';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import VisibleText from '../../cards/VisibleText.svelte';
  import { chatPaths, clickOptions } from '../paths';
  import { resolvedPath } from '../resolved.svelte';
  import Cover from './Cover.svelte';
  import GitChips from './cards/GitChips.svelte';
  import { rowSources } from './sources';
  import StepDetails from './StepDetails.svelte';
  import { stepIcon } from './stepIcon';

  interface Props {
    step: Step;
    /** Since the turn began, ms. */
    at?: number | null;
    cwd: string | null;
    open: boolean;
    /** 1: a call inside an opened group. */
    level?: 0 | 1;
    /** The line begins at the first step's sign and ends at the last's; a lone step has none. */
    first?: boolean;
    last?: boolean;
    onToggle: () => void;
    /** Where an agent's row goes, by its task id or call (the Agents panel opens its view); else the panel opens on it. */
    onAgent?: (key: string) => void;
  }

  let {
    step,
    at = null,
    cwd,
    open,
    level = 0,
    first = true,
    last = true,
    onToggle,
    onAgent,
  }: Props = $props();
  const t = i18n.t;
  const id = $props.id();
  const sources = rowSources();
  const paths = chatPaths();

  let call = $derived(step.kind === 'call' ? step.item : null);
  let words = $derived(stepWords(step, t, cwd));
  let card = $derived(call ? sessions.cardForTool(call.key) : undefined);
  let mark = $derived(stepMark(step, card));
  let answer = $derived(stepAnswer(card));
  let counts = $derived(stepCounts(step));
  let git = $derived(call && !call.denial ? gitChips(call.result?.structured) : []);
  let opens = $derived(stepOpens(step));
  let Icon = $derived(stepIcon(step));
  let thought = $derived(step.kind === 'thought');
  /** The row's height: a thought's is lower, it is quieter than what was done. */
  let high = $derived(thought ? 26 : 30);

  // Where a server, a skill or an agent comes from, when the chat knows it.
  let source = $derived.by(() => {
    const from = (label: { key: MessageKey; name?: string } | null) =>
      label ? t(label.key, { name: label.name ?? '' }) : '';
    if (step.kind === 'agent') return from(agentChip(step.item.agentType, sources?.report() ?? null).from);
    if (call?.toolKind === 'mcp') {
      const name = mcpServerName(call.name, call.mcpServer);
      const chip = name ? serverChip(name, sources?.servers() ?? []) : null;
      return chip ? { text: chip.name, tip: from(chip.source) } : '';
    }
    if (call?.toolKind === 'skill')
      return from(skillChip(words.title.split(' ')[0] ?? '', sources?.report() ?? null).from);
    return '';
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
  let code = $derived(call ? exitCode(call) : null);
  let exit = $derived(code === null ? '' : t('work.exit', { code }));
  let facts = $derived.by(() => {
    const out = stepFacts(step, t, cwd).filter((f) => f !== source && f !== exit);
    if (run && RUN[run.status]) out.push(t(RUN[run.status] as MessageKey));
    if (job && job.nextFireAt !== null) out.push(t('work.next', { time: formatClock(job.nextFireAt) }));
    return out;
  });

  // How long it took; while it runs, how long it runs so far (the clock only redraws).
  let since = $derived(stepSince(step));
  const clock = ticking(() => since !== null);
  let took = $derived(stepTook(step));
  let time = $derived.by(() => {
    if (since !== null) return formatTook(clock.now - since);
    // A thought says its time in its word; a failed command its exit code.
    return thought || exit ? '' : formatTook(took);
  });
  /** When it began, and how long it ran: what the row has no room for. */
  let timing = $derived.by(() => {
    if (at === null) return '';
    const ran = thought ? '' : formatTook(took);
    return ran
      ? t('work.startedRan', { at: formatSpan(at), took: ran })
      : t('work.started', { at: formatSpan(at) });
  });
  let tip = $derived([words.title === words.target ? '' : words.title, timing].filter(Boolean).join('\n'));

  /** Words, not code: a summary of a group, an agent's task, a message. */
  let prose = $derived(
    step.kind === 'group' ||
      step.kind === 'agent' ||
      (call !== null && ['message', 'schedule', 'notify', 'workflow'].includes(call.toolKind)),
  );

  // The file it names is a link once the core found it in the chat's folders.
  let file = $derived(paths ? stepFile(step) : null);
  const where = resolvedPath(paths, () => file?.path ?? null);
  let linked = $derived(where.value && !where.value.isDir ? where.value : null);

  function openFile(event: MouseEvent): void {
    if (!paths || !file || !linked) return;
    event.preventDefault();
    event.stopPropagation();
    paths.open(linked, file.line, { ...clickOptions(event), find: file.find });
  }

  function fileMenu(event: MouseEvent): void {
    if (!paths || !file) return;
    event.preventDefault();
    event.stopPropagation();
    paths.menu(event, { path: file.path, line: file.line, resolved: where.value ?? null });
  }

  function press(): void {
    if (opens !== 'agent') onToggle();
    else if (step.kind === 'agent') {
      const key = step.item.taskId ?? step.item.key;
      if (onAgent) onAgent(key);
      else if (paths) ui.openAgents(paths.chatId, [key]);
    }
  }

  let denied = $derived(step.kind === 'denial' ? step.item.denial : call?.denial ? call.denial : null);
  let red = $derived(mark === 'failed' || mark === 'denied');

  // The line's parts in this row: above its sign (to 3 px off it) and below it. A call in a group
  // has no sign on the line, which runs past it to its middle, or on when more follows.
  const SIGN = 16;
  let above = $derived(level === 1 ? high / 2 : first ? 0 : (high - SIGN) / 2 - 3);
  let below = $derived(level === 1 ? high / 2 : (high + SIGN) / 2 + 3);
</script>

<div class="relative" data-step={step.kind === 'call' ? step.item.toolKind : step.kind} data-mark={mark}>
  {#if above > 0}
    <span
      class="pointer-events-none absolute top-0 left-[7.5px] w-px bg-line-strong"
      style:height="{above}px"
      aria-hidden="true"
      data-rail="above"
    ></span>
  {/if}
  {#if !last}
    <span
      class="pointer-events-none absolute bottom-0 left-[7.5px] w-px bg-line-strong"
      style:top="{below}px"
      aria-hidden="true"
      data-rail="below"
    ></span>
  {/if}
  <div class={cn('flex gap-2.5', level === 1 && 'pl-[26px]')}>
    <span
      class={cn('grid w-4 shrink-0 place-items-center', red ? 'text-error' : 'text-faint')}
      style:height="{high}px"
      data-step-sign
    >
      {#if mark === 'working'}
        <Spinner />
      {:else if mark === 'waits'}
        <StateMark state="needsYou" label={t('work.waits')} />
      {:else if mark === 'failed'}
        <CircleX size={16} /><span id="{id}-mark" class="sr-only">{t('ui.mark.failed')}</span>
      {:else if mark === 'denied'}
        <ShieldX size={16} />
      {:else}
        <Icon size={16} />
      {/if}
    </span>
    <div class="min-w-0 flex-1">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        oncontextmenu={file ? fileMenu : undefined}
        class={cn(
          'relative -ml-1.5 flex items-center gap-2 rounded-sm px-1.5 text-row',
          opens && 'hover:bg-hover',
        )}
        style:min-height="{high}px"
      >
        {#if opens}
          <Cover
            labelledby="{id}-words {id}-facts {id}-mark"
            expanded={opens === 'agent' ? undefined : open}
            {tip}
            lines
            onclick={press}
          />
        {/if}
        <Tip text={opens ? '' : tip} lines>
          {#snippet children({ props })}
            <span {...props} id="{id}-words" class="flex min-w-0 flex-1 items-center gap-2">
              <span class={cn('shrink-0', since !== null ? 'shimmer' : thought ? 'text-faint' : 'text-fg')}>
                {words.word}
              </span>
              {#if words.target}
                {#if linked}
                  <!-- A shortcut inside the row, for the pointer; the keyboard opens the file from the
                       details. It stands over the row's cover: it says the whole path itself. -->
                  <Tip text={linked.display === words.target ? '' : linked.display}>
                    {#snippet children({ props: link })}
                      <span
                        {...link}
                        class="relative min-w-0 truncate font-mono text-caption text-muted underline-offset-3 hover:underline"
                        use:fullText
                        onclick={openFile}
                        onauxclick={(e) => {
                          if (e.button === 1) openFile(e);
                        }}
                        data-path-link="step"
                        data-press
                      >
                        <VisibleText text={words.target} />
                      </span>
                    {/snippet}
                  </Tip>
                {:else}
                  <span
                    class={cn('min-w-0 truncate text-muted', !prose && 'font-mono text-caption')}
                    use:fullText
                  >
                    <VisibleText text={words.target} />
                  </span>
                {/if}
              {/if}
              {#if typeof source === 'string'}
                {#if source}<span class="min-w-0 shrink-[2] truncate text-label text-faint">
                    {source}
                  </span>{/if}
              {:else}
                <Tip text={source.tip} off={source.tip === ''}>
                  {#snippet children({ props: from })}
                    <span {...from} class="relative min-w-0 shrink-[2] truncate text-label text-faint">
                      <VisibleText text={source.text} />
                    </span>
                  {/snippet}
                </Tip>
              {/if}
              {#if counts}
                <span class="shrink-0 text-label whitespace-nowrap tabular-nums">
                  {#if counts.added}<span class="text-change-add">+{counts.added}</span>{/if}
                  {#if counts.removed}<span class="text-change-del">−{counts.removed}</span>{/if}
                </span>
              {/if}
            </span>
          {/snippet}
        </Tip>
        {#if facts.length > 0 || exit || time}
          <span id="{id}-facts" class="flex shrink-0 items-center gap-2 text-label tabular-nums">
            {#each facts as fact (fact)}<span class="text-faint">{fact}</span>{/each}
            {#if exit}<span class="text-error">{exit}</span>{/if}
            {#if time}<span class="text-faint" data-step-time>{time}</span>{/if}
          </span>
        {/if}
        {#if git.length > 0}<GitChips chips={git} />{/if}
        {#if answer && mark !== 'denied'}
          <span class="shrink-0 text-label text-muted" data-step-answer={answer}>
            {t(answer === 'allowOnce' ? 'work.allowedOnce' : 'work.allowedAlways')}
          </span>
        {/if}
        {#if mark === 'denied'}
          <span id="{id}-mark" class="shrink-0 text-label text-error">
            {t(denied ? denialLabel(denied) : 'work.denied')}
          </span>
        {:else if mark === 'stopped'}
          <span id="{id}-mark" class="shrink-0 text-label text-muted">{t('line.stopped')}</span>
        {/if}
        {#if opens}
          {#if open}<ChevronDown size={14} class="shrink-0 text-faint" />{:else}<ChevronRight
              size={14}
              class="shrink-0 text-faint"
            />{/if}
        {:else}
          <span class="w-3.5 shrink-0"></span>
        {/if}
      </div>
      {#if open && opens === 'details'}
        <StepDetails {step} {cwd} entry={card} rail />
      {/if}
    </div>
  </div>
</div>
