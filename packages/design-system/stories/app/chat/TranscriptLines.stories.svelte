<script module lang="ts">
  // The lines of a transcript that are neither a message nor a turn's work, drawn from what the
  // timeline gives them: a message the CLI put in (a peer's, a channel's), where a turn the CLI began
  // by itself starts, an answer it took back (folded, and opened), and the dividers (the context
  // compacted, a fork's parent, a chat a summary started, a parent that could not be read).
  import { defineMeta } from '@storybook/svelte-vite';
  import { InjectedItem, TextItem } from '$lib/chat/timeline.svelte';
  import ChatDivider from '$lib/components/chat/rows/ChatDivider.svelte';
  import InjectedMessage from '$lib/components/chat/rows/InjectedMessage.svelte';
  import OriginLine from '$lib/components/chat/rows/OriginLine.svelte';
  import WithdrawnLine from '$lib/components/chat/rows/WithdrawnLine.svelte';

  const { Story } = defineMeta({ title: 'App/Chat/TranscriptLines', component: ChatDivider });

  const NOW = Date.UTC(2026, 11, 11, 9, 30);

  function withdrawn(text: string): TextItem {
    const item = new TextItem('t:w1:0', null, NOW);
    item.text = text;
    item.streaming = false;
    item.retracted = 'superseded';
    return item;
  }

  const TAKEN_BACK =
    'The resize goes through `size_for` already, so nothing changes here. (The CLI took this answer back when the turn was retried.)';
  const open = () => undefined;
</script>

<Story name="A message the CLI put in" asChild>
  <div class="mx-auto grid max-w-chat gap-4">
    <InjectedMessage
      item={new InjectedItem('i:1', NOW, 'The deploy finished: staging is on 0.2.1.', 'channel')}
    />
    <InjectedMessage
      item={new InjectedItem('i:2', NOW, 'Look at the failing bridge test before you merge.', 'peer')}
    />
    <InjectedMessage
      item={new InjectedItem(
        'i:3',
        NOW,
        'A long note from elsewhere that runs over more than one line, so that its wrap and its column can be seen beside the messages of the user and the answers of the agent.',
        null,
      )}
    />
  </div>
</Story>

<Story name="Where a turn of its own began" asChild>
  <div class="mx-auto grid max-w-chat gap-4">
    <OriginLine origin={{ kind: 'cron', runId: null }} />
    <OriginLine origin={{ kind: 'wakeup', runId: null }} />
    <OriginLine origin={{ kind: 'task-notification', runId: null }} />
  </div>
</Story>

<Story name="An answer taken back" asChild>
  <div class="mx-auto grid max-w-chat gap-4">
    <WithdrawnLine item={withdrawn(TAKEN_BACK)} open={false} onToggle={() => undefined} />
    <WithdrawnLine item={withdrawn(TAKEN_BACK)} open onToggle={() => undefined} />
  </div>
</Story>

<Story name="Dividers" asChild>
  <div class="mx-auto grid max-w-chat gap-6">
    <ChatDivider divider={{ kind: 'compacted' }} onOpen={open} />
    <ChatDivider
      divider={{ kind: 'branched', sessionId: 'm1', title: 'Add a resize clamp', exists: true, at: NOW }}
      onOpen={open}
      name={() => 'Add a resize clamp'}
    />
    <ChatDivider
      divider={{
        kind: 'branched',
        sessionId: 'gone',
        title: 'A chat that was deleted',
        exists: false,
        at: NOW,
      }}
      onOpen={open}
    />
    <ChatDivider
      divider={{ kind: 'handedFrom', sessionId: 'm1', title: 'Add a resize clamp', exists: true, at: NOW }}
      onOpen={open}
      name={() => 'Add a resize clamp'}
    />
    <ChatDivider divider={{ kind: 'parent', title: 'Add a resize clamp', error: null }} onOpen={open} />
    <ChatDivider
      divider={{ kind: 'parent', title: 'Add a resize clamp', error: 'The history could not be read.' }}
      onOpen={open}
    />
  </div>
</Story>
