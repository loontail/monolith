<script module lang="ts">
  // A chat's plan as a document (the app's chat/plan/PlanDocument, a `doc` tab of the chat), over the
  // dev mocks: a plan approved earlier, and one that waits for its answer, whose card stands at the
  // bottom so it can be answered there.
  import { defineMeta } from '@storybook/svelte-vite';
  import PlanDocument from '$lib/components/chat/plan/PlanDocument.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { shownChat, until } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/PlanDocument',
    component: PlanDocument,
    parameters: { frame: 'bare' },
  });

  /** The plan tab of the chat `id`, its events read. */
  const planOf =
    (id: string, waits = false) =>
    async () => {
      await shownChat(id, ({ session }) => !waits || session.openCards.length > 0);
      layout.openDoc(id, 'plan', 'Plan');
      await until(() => layout.active?.id.endsWith(':plan') === true);
      return { tab: layout.active };
    };
</script>

{#snippet doc(_args: unknown, context: { loaded: Record<string, unknown> })}
  <div class="flex h-screen surface-window p-2">
    <div
      class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden surface-sheet"
      data-island
      data-pane
    >
      <PlanDocument tab={context.loaded.tab as TabRef} visible />
    </div>
  </div>
{/snippet}

<Story name="Approved" parameters={{ mocks: 'plan-approved', setup: planOf('m2') }} template={doc} />

<Story
  name="Waiting for its answer"
  parameters={{ mocks: 'ref,chat-plan', setup: planOf('decide', true) }}
  template={doc}
/>
