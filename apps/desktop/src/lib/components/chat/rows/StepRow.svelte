<script lang="ts">
  // One step of opened work (docs/design/redesign/chat.md 2.5): when, what, what it acted on, what
  // came of it. The whole row opens it; a file it names is a link of its own. The Agents panel's Steps
  // are the same row.
  import { fullText, StateMark, Tip } from '$lib/components/ui';
  import { ChevronDown, ChevronRight, X } from '$lib/components/ui/icons';
  import { agentChip, serverChip, skillChip } from '$lib/extensions/chips';
  import { formatClock, formatSpan } from '$lib/chat/format';
  import { gitChips } from '$lib/chat/cards';
  import {
    stepAnswer,
    stepCounts,
    stepFacts,
    stepFile,
    stepMark,
    stepOpens,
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

  interface Props {
    step: Step;
    /** Since the turn began, ms. */
    at?: number | null;
    cwd: string | null;
    open: boolean;
    /** 1: a call inside an opened group. */
    level?: 0 | 1;
    onToggle: () => void;
  }

  let { step, at = null, cwd, open, level = 0, onToggle }: Props = $props();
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
  let facts = $derived.by(() => {
    const out = stepFacts(step, t, cwd).filter((f) => f !== source);
    if (run && RUN[run.status]) out.push(t(RUN[run.status] as MessageKey));
    if (job && job.nextFireAt !== null) out.push(t('work.next', { time: formatClock(job.nextFireAt) }));
    return out;
  });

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
    else if (step.kind === 'agent' && paths) ui.openAgents(paths.chatId, [step.item.taskId ?? step.item.key]);
  }

  let denied = $derived(step.kind === 'denial' ? step.item.denial : call?.denial ? call.denial : null);
</script>

<div data-step={step.kind === 'call' ? step.item.toolKind : step.kind} data-mark={mark}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    oncontextmenu={file ? fileMenu : undefined}
    class={cn(
      'relative flex h-9 items-center gap-3 px-[13px] text-row',
      level === 1 && 'pl-[59px]',
      opens && 'hover:bg-hover',
    )}
  >
    {#if opens}
      <Cover
        labelledby="{id}-words"
        expanded={opens === 'agent' ? undefined : open}
        tip={words.title === words.target ? undefined : words.title}
        onclick={press}
      />
    {/if}
    {#if level === 0}
      <span class="w-[34px] shrink-0 text-muted tabular-nums">{at === null ? '' : formatSpan(at)}</span>
    {/if}
    <span id="{id}-words" class="flex min-w-0 flex-1 items-center gap-3">
      <span class="min-w-9 shrink-0">{words.word}</span>
      {#if words.target}
        {#if linked}
          <!-- A shortcut inside the row, for the pointer; the keyboard opens the file from the details.
               It stands over the row's cover: it says the whole path itself. -->
          <Tip text={linked.display === words.target ? '' : linked.display}>
            {#snippet children({ props })}
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
              <span
                {...props}
                class="relative min-w-0 cursor-pointer truncate font-mono text-caption text-muted underline-offset-3 hover:underline"
                use:fullText
                onclick={openFile}
                onauxclick={(e) => {
                  if (e.button === 1) openFile(e);
                }}
                data-path-link="step"
              >
                <VisibleText text={words.target} />
              </span>
            {/snippet}
          </Tip>
        {:else}
          <!-- Under the cover its tooltip is the cover's; a row that does not open has none. -->
          <Tip text={!opens && words.title !== words.target ? words.title : ''}>
            {#snippet children({ props })}
              <span {...props} class="min-w-0 truncate font-mono text-caption text-muted" use:fullText>
                <VisibleText text={words.target} />
              </span>
            {/snippet}
          </Tip>
        {/if}
      {/if}
      {#if typeof source === 'string'}
        {#if source}<span class="min-w-0 shrink-[2] truncate text-label text-faint">{source}</span>{/if}
      {:else}
        <Tip text={source.tip} off={source.tip === ''}>
          {#snippet children({ props })}
            <span {...props} class="relative min-w-0 shrink-[2] truncate text-label text-faint">
              <VisibleText text={source.text} />
            </span>
          {/snippet}
        </Tip>
      {/if}
      {#each facts as fact (fact)}
        <span class="shrink-0 text-label text-muted tabular-nums">{fact}</span>
      {/each}
      {#if counts}
        <span class="shrink-0 text-label whitespace-nowrap tabular-nums">
          {#if counts.added}<span class="text-ok">+{counts.added}</span>{/if}
          {#if counts.removed}<span class="text-error">−{counts.removed}</span>{/if}
        </span>
      {/if}
    </span>
    {#if git.length > 0}<GitChips chips={git} />{/if}
    {#if answer && mark !== 'denied'}
      <span class="shrink-0 text-label text-muted" data-step-answer={answer}>
        {t(answer === 'allowOnce' ? 'work.allowedOnce' : 'work.allowedAlways')}
      </span>
    {/if}
    {#if mark === 'working'}
      <StateMark state="working" />
    {:else if mark === 'waits'}
      <StateMark state="needsYou" label={t('work.waits')} />
    {:else if mark === 'failed'}
      <X size={14} class="shrink-0 text-error" /><span class="sr-only">{t('ui.mark.failed')}</span>
    {:else if mark === 'denied'}
      <span class="shrink-0 text-label text-error">
        {t(denied ? denialLabel(denied) : 'work.denied')}
      </span>
    {:else if mark === 'stopped'}
      <span class="shrink-0 text-label text-muted">{t('line.stopped')}</span>
    {/if}
    {#if opens}
      {#if open}<ChevronDown size={13} class="shrink-0 text-faint" />{:else}<ChevronRight
          size={13}
          class="shrink-0 text-faint"
        />{/if}
    {:else}
      <span class="w-[13px] shrink-0"></span>
    {/if}
  </div>
  {#if open && opens === 'details'}
    <StepDetails {step} {cwd} entry={card} />
  {/if}
</div>
