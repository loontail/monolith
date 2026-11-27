<script lang="ts">
  // One background command or watcher (docs/design/redesign/agents-inbox.md 2.2, D1): how it stands;
  // its card (time, when it stops on its own, who started it); its whole command line when the title
  // does not hold it; its output, read while the view shows; and Stop while it runs. Esc goes back
  // to the list and never reaches the chat.
  import { ticking } from '$lib/agents/clock.svelte';
  import { firstLine, type CommandNode } from '$lib/agents/model';
  import { agentTitle, commandText } from '$lib/agents/words';
  import { formatMoment, formatSpan } from '$lib/chat/format';
  import { CardList, KeyValueRow, PanelBody, StateMark, type MarkState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../cards/VisibleText.svelte';
  import { focusBackWhenOff } from './focus.svelte';
  import StopButton from './StopButton.svelte';
  import TaskOutput from './TaskOutput.svelte';
  import ViewHead from './ViewHead.svelte';

  interface Props {
    node: CommandNode;
    session: LiveSession;
    onback: () => void;
  }

  let { node, session, onback }: Props = $props();
  const t = i18n.t;

  /** A command line longer than this has a card of its own. */
  const LONG = 48;

  let running = $derived(node.state === 'working');
  const clock = ticking(() => running && node.startedAt !== null);
  const MARK: Readonly<Record<CommandNode['state'], MarkState>> = {
    working: 'working',
    done: 'done',
    failed: 'failed',
    stopped: 'stopped',
  };

  let title = $derived(firstLine(node.command));
  let long = $derived(node.command.trim().includes('\n') || node.command.trim().length > LONG);
  let time = $derived.by(() => {
    if (node.startedAt === null) return null;
    if (running) return clock.now - node.startedAt;
    return node.endedAt === null ? null : node.endedAt - node.startedAt;
  });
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
    {#snippet mark()}<StateMark state={MARK[node.state]} />{/snippet}
  </ViewHead>

  <CardList label={t('agents.card.command')} data-agent-facts>
    {#if time !== null}<KeyValueRow name={t('agents.row.time')} value={formatSpan(time)} />{/if}
    {#if running && node.stopsAt !== null}
      <KeyValueRow name={t('agents.row.stopsAt')} value={formatMoment(node.stopsAt)} />
    {/if}
    <KeyValueRow
      name={t('agents.row.startedBy')}
      value={node.parent ? agentTitle(node.parent, t) : t('agents.row.thisChat')}
    />
  </CardList>

  {#if long}
    <CardList label={t('agents.card.commandLine')} data-agent-command>
      <pre
        class="px-3.5 py-[11px] font-mono text-label wrap-anywhere whitespace-pre-wrap select-text"><VisibleText
          text={node.command.trim()}
        /></pre>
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
