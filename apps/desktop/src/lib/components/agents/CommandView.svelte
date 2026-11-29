<script lang="ts">
  // One background command or watcher: what it is for (its description, else its command line's
  // first line) and how it stands; its card (time, when it stops on its own, the agent that started
  // it); what it ran, its whole command line, to copy; its output, read while the view shows; and
  // Stop while it runs. Esc goes back to the list and never reaches the chat.
  import { ticking } from '$lib/agents/clock.svelte';
  import { commandTime, commandTitle, firstLine, type CommandNode } from '$lib/agents/model';
  import { commandText } from '$lib/agents/words';
  import { formatMoment, formatSpan } from '$lib/chat/format';
  import { CardList, CopyButton, KeyValueRow, PanelBody, StateMark } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../cards/VisibleText.svelte';
  import { focusBackWhenOff } from './focus.svelte';
  import { AGENT_MARK } from './marks';
  import StartedBy from './StartedBy.svelte';
  import StopButton from './StopButton.svelte';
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

  let title = $derived(firstLine(node.description) || commandTitle(node));
  let command = $derived(node.command?.trim() ?? '');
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

<PanelBody bind:ref={body} {onkeydown} data-agent-view={node.key}>
  <ViewHead {title} standing={commandText(node, t)} {onback}>
    {#snippet mark()}<StateMark state={AGENT_MARK[node.state]} />{/snippet}
  </ViewHead>

  {#if time !== null || stopsAt !== null || node.parent}
    <CardList label={t('agents.card.command')} data-agent-facts>
      {#if time !== null}<KeyValueRow name={t('agents.row.time')} value={formatSpan(time)} />{/if}
      {#if stopsAt !== null}
        <KeyValueRow name={t('agents.row.stopsAt')} value={formatMoment(stopsAt)} />
      {/if}
      <StartedBy parent={node.parent} as="row" {onopen} />
    </CardList>
  {/if}

  {#if command !== ''}
    <CardList label={t('agents.card.commandLine')} data-agent-command>
      <div class="group relative">
        <pre
          class="py-[11px] pr-10 pl-3.5 font-mono text-label wrap-anywhere whitespace-pre-wrap select-text"><VisibleText
            text={command}
          /></pre>
        <span class="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <CopyButton size="sm" text={command} />
        </span>
      </div>
    </CardList>
  {/if}

  {#if node.taskId}
    <CardList label={t('agents.card.output')}>
      {#key node.taskId}<TaskOutput {session} {node} />{/key}
    </CardList>
  {/if}

  {#if stops}
    <StopButton label={t('agents.stop.command')} stopping={node.stopping} error={stopError} onstop={stop} />
  {/if}
</PanelBody>
