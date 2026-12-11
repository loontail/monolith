<script module lang="ts">
  // A Stop that would also end work in the background (the app's chat/StopDialog) asks first and
  // lists it, over the dev mocks: the chat menu's Stop of a chat whose agent works in the
  // background. Nothing is written until "Stop all".
  import { defineMeta } from '@storybook/svelte-vite';
  import StopDialog from '$lib/components/chat/StopDialog.svelte';
  import { sessions } from '$lib/stores';
  import { shownChat, until, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/StopDialog',
    component: StopDialog,
    parameters: { frame: 'bare' },
  });

  /** Stop of the chat m1, once what it would end is there. */
  const asked = (ready: (shown: ShownChat) => boolean) => async () => {
    const shown = await shownChat('m1', ready);
    await until(() => {
      if (shown.session.parts.activity.confirm === null) void sessions.stop('m1');
      return shown.session.parts.activity.confirm !== null;
    }, 4_000);
    return shown;
  };
  const agentRuns = ({ session }: ShownChat) => session.parts.activity.stoppable.length > 0;
</script>

<Story name="Stop the chat" parameters={{ mocks: 'demo,bg-agent,bg-long', setup: asked(agentRuns) }}>
  {#snippet template(_args, context)}
    <StopDialog session={(context.loaded as unknown as ShownChat).session} />
  {/snippet}
</Story>
