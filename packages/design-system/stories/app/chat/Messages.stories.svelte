<script module lang="ts">
  // Rows of a chat's transcript: the user's message (UserBubble) and the answer (AnswerMessage), made
  // from the timeline's own items, as the transcript makes them. No mocks: the rows draw what they
  // are given.
  import { defineMeta } from '@storybook/svelte-vite';
  import { TextItem, UserItem } from '$lib/chat/timeline.svelte';
  import AnswerMessage from '$lib/components/chat/rows/AnswerMessage.svelte';
  import UserBubble from '$lib/components/chat/rows/UserBubble.svelte';

  const { Story } = defineMeta({ title: 'App/Chat/Messages', component: AnswerMessage });

  const NOW = Date.UTC(2026, 11, 11, 9, 30);

  function asked(text: string): UserItem {
    return new UserItem('u:1', NOW, text, [], false);
  }
  function answered(text: string): TextItem {
    const item = new TextItem('t:m1:0', null, NOW + 60_000);
    item.text = text;
    item.streaming = false;
    return item;
  }

  const QUESTION = 'Why does the migration test fail on CI but not here?';
  const ANSWER = [
    'The test reads `DATABASE_URL` before the fixture sets it, so on CI it connects to the default database.',
    '',
    '1. Move the read into `setup()`.',
    '2. Run `cargo test -p monolith-store migration` again.',
  ].join('\n');
</script>

<Story name="A question and its answer" asChild>
  <div class="mx-auto grid max-w-chat gap-4">
    <UserBubble item={asked(QUESTION)} onFork={() => undefined} />
    <AnswerMessage item={answered(ANSWER)} tokens={312} last onFork={() => undefined} />
  </div>
</Story>

<Story name="Not sent" asChild>
  <div class="mx-auto grid max-w-chat gap-4">
    <UserBubble
      item={Object.assign(asked('Run the whole suite once more'), { notSent: true })}
      onRetry={() => undefined}
    />
  </div>
</Story>
