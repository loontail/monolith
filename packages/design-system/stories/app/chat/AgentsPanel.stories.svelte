<script module lang="ts">
  // The Agents panel (the app's agents/AgentsPanel, with its Stop all in the head) beside the chat it
  // is for, over the dev mocks: who works for the chat, on what, right now. The list at work, one
  // agent as its work, a finished one, a command with its output, a schedule, a workflow with its
  // phases (at work, done, failed), the list of a workflow, a chat with no agents, and Stop all's
  // question.
  import { defineMeta } from '@storybook/svelte-vite';
  import AgentsPanel from '$lib/components/agents/AgentsPanel.svelte';
  import AgentsStopAll from '$lib/components/agents/AgentsStopAll.svelte';
  import PanelPage from './PanelPage.svelte';
  import { chatSetup, click, settle, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/AgentsPanel',
    component: AgentsPanel,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/agents/AgentsBody.svelte',
        '$lib/components/agents/AgentList.svelte',
        '$lib/components/agents/AgentView.svelte',
        '$lib/components/agents/CommandView.svelte',
        '$lib/components/agents/ScheduleView.svelte',
        '$lib/components/agents/ViewHead.svelte',
        '$lib/components/agents/StopButton.svelte',
        '$lib/components/agents/StartedBy.svelte',
        '$lib/components/agents/TaskText.svelte',
        '$lib/components/agents/TaskOutput.svelte',
        '$lib/components/agents/TerminalText.svelte',
        '$lib/components/agents/WorkflowBranch.svelte',
        '$lib/components/agents/PhaseRibbon.svelte',
        '$lib/components/agents/PhaseRow.svelte',
        '$lib/components/agents/PhaseAgent.svelte',
        '$lib/components/agents/StopAllDialog.svelte',
      ],
    },
  });

  const AT = 'ref,open:working,tabs:git=atlas+chat';
  const WORKFLOW = 'ref,ref-workflow,open:audit';
</script>

{#snippet panel(_args: unknown, context: { loaded: Record<string, unknown> })}
  {@const shown = context.loaded as unknown as ShownChat}
  {@const ctx = { projectId: shown.chat.session.projectId, chat: shown.chat, session: shown.session }}
  <PanelPage chat={shown.chat} title="Agents">
    {#snippet actions()}<AgentsStopAll context={ctx} />{/snippet}
    {#snippet view()}<AgentsPanel context={ctx} />{/snippet}
  </PanelPage>
{/snippet}

<Story name="At work" parameters={{ mocks: AT, setup: chatSetup('working') }} template={panel} />

<Story
  name="One agent"
  parameters={{ mocks: `${AT},agent:working-trace`, setup: chatSetup('working') }}
  template={panel}
/>

<Story
  name="A finished agent"
  parameters={{ mocks: `${AT},agent:ref_fix`, setup: chatSetup('working') }}
  template={panel}
/>

<Story
  name="A command"
  parameters={{ mocks: `${AT},agent:ref_dev`, setup: chatSetup('working') }}
  template={panel}
/>

<Story
  name="A schedule"
  parameters={{ mocks: `${AT},agent:cron:check-the-build`, setup: chatSetup('working') }}
  template={panel}
/>

<Story
  name="A workflow"
  parameters={{ mocks: `${WORKFLOW},agent:ref_audit`, setup: chatSetup('audit') }}
  template={panel}
/>

<Story
  name="A workflow, done"
  parameters={{ mocks: `${WORKFLOW},ref-workflow-done,agent:ref_audit`, setup: chatSetup('audit') }}
  template={panel}
/>

<Story
  name="A workflow, failed"
  parameters={{ mocks: `${WORKFLOW},ref-workflow-failed,agent:ref_audit`, setup: chatSetup('audit') }}
  template={panel}
/>

<Story
  name="A workflow in the list"
  parameters={{ mocks: WORKFLOW, setup: chatSetup('audit') }}
  template={panel}
/>

<Story
  name="Agents and commands of a turn"
  parameters={{ mocks: 'demo,act,open:m1', setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="Schedules and a checklist"
  parameters={{ mocks: 'demo,wf,open:m1', setup: chatSetup('m1') }}
  template={panel}
/>

<Story name="No agents" parameters={{ mocks: 'ref,open:done', setup: chatSetup('done') }} template={panel} />

<Story
  name="Stop all asks first"
  parameters={{ mocks: AT, setup: chatSetup('working') }}
  template={panel}
  play={async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await click(canvasElement, '[data-agents-stop-all] button, button[data-agents-stop-all]');
    await settle(500);
  }}
/>
