<script lang="ts">
  // One pending wakeup or cron: when it fires; its card
  // (next, how often, until when, the agent that scheduled it); what it will ask; and "Cancel this schedule",
  // which sends Claude a message as the user's own on the click and then reads "Asked to cancel"
  // until the job is gone, or for a minute (the store's CANCEL_ASKED_MS); the focus it had goes to "All
  // agents" meanwhile. No control request cancels a schedule: Claude does. It needs the chat's
  // process; without one nothing fires and the button is left out.
  import type { ScheduleNode } from '$lib/agents/model';
  import { scheduleTitle, scheduleWhen } from '$lib/agents/words';
  import { scheduleWords } from '$lib/activity/schedule';
  import { formatMoment } from '$lib/chat/format';
  import { Button, CardList, KeyValueRow, PanelBody, scrollEdge } from '@monolith/design-system';
  import { Clock } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { focusBackWhenOff } from './focus.svelte';
  import StartedBy from './StartedBy.svelte';
  import TaskText from './TaskText.svelte';
  import ViewHead from './ViewHead.svelte';

  interface Props {
    node: ScheduleNode;
    session: LiveSession;
    onback: () => void;
    /** Opens the agent that scheduled it. */
    onopen: (key: string) => void;
  }

  let { node, session, onback, onopen }: Props = $props();
  const t = i18n.t;

  let job = $derived(node.job);
  let asked = $derived(session.parts.activity.askedToCancel.has(job.id));
  let busy = $state(false);
  let body: HTMLElement | null = $state(null);
  focusBackWhenOff(
    () => session.running && !asked && !busy,
    () => body?.querySelector('[data-agent-cancel]'),
  );

  async function cancel(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      await sessions.activity.cancelSchedule(session, job);
    } finally {
      busy = false;
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onback();
  }
</script>

<PanelBody bind:ref={body} {onkeydown} {@attach scrollEdge} data-agent-view={node.key}>
  <ViewHead
    title={scheduleTitle(node, t)}
    standing={scheduleWhen(node, t, (ts) => formatMoment(ts))}
    {onback}
  >
    {#snippet mark()}<span class="grid w-4 shrink-0 place-items-center"><Clock size={16} /></span>{/snippet}
  </ViewHead>

  <CardList label={t('agents.card.schedule')} data-agent-facts>
    {#if job.nextFireAt !== null}
      <KeyValueRow name={t('agents.row.next')} value={formatMoment(job.nextFireAt)} />
    {/if}
    <KeyValueRow
      name={t('agents.row.repeats')}
      value={job.recurring ? (scheduleWords(job) ?? '') : t('agents.row.once')}
    />
    {#if job.recurring && job.expiresAt !== null}
      <KeyValueRow name={t('agents.row.until')} value={formatMoment(job.expiresAt)} />
    {/if}
    <StartedBy parent={node.parent} as="row" {onopen} />
  </CardList>

  {#if node.prompt}
    <CardList label={t('agents.card.task')}><TaskText text={node.prompt} /></CardList>
  {/if}

  {#if session.running}
    <Button variant="outline" full disabled={asked || busy} onclick={cancel} data-agent-cancel>
      {asked ? t('agents.schedule.asked') : t('agents.schedule.cancel')}
    </Button>
  {/if}
</PanelBody>
