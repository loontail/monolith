<script lang="ts">
  // One background command or watcher: its command line's first line as its title, as the list
  // names it (what it is for in its tooltip), else what it is for; a faint line of how it stands
  // and its time, when it stops on its own and who started it ("Running 1:19 · stops at 19:58 ·
  // started by this chat", an agent as a link to it); Stop at the right of "All agents" while it
  // runs; then a terminal: its whole command line on top, to copy, its output under it, read while
  // the view shows (TaskOutput). Esc goes back to the list and never reaches the chat.
  import { ticking } from '$lib/agents/clock.svelte';
  import { commandTime, commandTitle, firstLine, type CommandNode } from '$lib/agents/model';
  import { agentTitle, commandFacts } from '$lib/agents/words';
  import { formatMoment } from '$lib/chat/format';
  import { Button, CutText, PanelBody, scrollEdge } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { focusBackWhenOff } from './focus.svelte';
  import StopButton from './StopButton.svelte';
  import StopFailed from './StopFailed.svelte';
  import TaskOutput from './TaskOutput.svelte';
  import ViewHead from './ViewHead.svelte';

  interface Props {
    node: CommandNode;
    session: LiveSession;
    onback: () => void;
    /** Opens the agent that started it. */
    onopen: (key: string) => void;
  }

  let { node, session, onback, onopen }: Props = $props();
  const t = i18n.t;

  let running = $derived(node.state === 'working');
  const clock = ticking(() => running && node.startedAt !== null);

  let title = $derived(commandTitle(node));
  let command = $derived(node.command?.trim() ?? '');
  /** What it is for, where the title does not say it. */
  let tip = $derived.by(() => {
    const what = firstLine(node.description);
    return command !== '' && what !== '' && what !== title ? what : null;
  });
  let time = $derived(commandTime(node, clock.now));
  let stopsAt = $derived(running ? node.stopsAt : null);
  let stopError = $derived(node.taskId ? (session.parts.activity.stopErrors.get(node.taskId) ?? null) : null);
  let stops = $derived(running && node.taskId !== null && session.running);
  let body: HTMLElement | null = $state(null);
  focusBackWhenOff(
    () => stops,
    () => body?.querySelector('[data-agent-stop]'),
  );

  function stop(): void {
    if (node.taskId) void sessions.activity.stopTask(session, node.taskId);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onback();
  }
</script>

<PanelBody bind:ref={body} {onkeydown} {@attach scrollEdge} data-agent-view={node.key}>
  <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5">
    <ViewHead {title} mono={command !== ''} {tip} {onback}>
      {#snippet facts()}
        {commandFacts(node, time, stopsAt, (ts) => formatMoment(ts), t)}
        <span aria-hidden="true">·</span>
        {#if node.parent}
          {@const parent = node.parent}
          {t('agents.facts.byAgent')}
          <Button
            variant="link"
            size="sm"
            class="min-w-0"
            onclick={() => onopen(parent.key)}
            data-agent-parent
          >
            <CutText text={agentTitle(parent, t)} />
          </Button>
        {:else}
          {t('agents.facts.byChat')}
        {/if}
      {/snippet}
      {#snippet action()}
        {#if stops}
          <StopButton label={t('agents.stop.command')} stopping={node.stopping} onstop={stop} />
        {/if}
      {/snippet}
      {#snippet more()}<StopFailed error={stopError} stopping={node.stopping} />{/snippet}
    </ViewHead>

    {#if node.taskId || command !== ''}
      {#key node.taskId}<TaskOutput {session} {node} {command} />{/key}
    {/if}
  </div>
</PanelBody>
