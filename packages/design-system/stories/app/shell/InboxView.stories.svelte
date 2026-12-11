<script module lang="ts">
  // The Inbox (the app's InboxView): the chats that need the user, then those that work with their
  // agents under them, and "Stop all"; empty when nothing needs anyone; the chats loading, or not
  // read at all with one Try again.
  import { defineMeta } from '@storybook/svelte-vite';
  import { userEvent } from 'storybook/test';
  import InboxView from '$lib/components/inbox/InboxView.svelte';
  import { readAgain } from '$lib/components/shell/start';
  import { INBOX_TAB, type TabRef } from '$lib/layout/strip';
  import { asInWindow, find, startingInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/InboxView',
    component: InboxView,
    args: { visible: true },
    parameters: { mocks: 'ref,open:working', setup: asInWindow() },
  });

  /** The Inbox's tab, as the strip has it. */
  const TAB: TabRef = { id: INBOX_TAB, kind: 'inbox', title: '', projectId: null };
</script>

{#snippet inbox(args: { visible: boolean })}
  <div class="flex h-[680px] flex-col"><InboxView tab={TAB} {...args} /></div>
{/snippet}

<Story name="Chats that need the user and that work" template={inbox} />

<Story
  name="With background agents"
  parameters={{ mocks: 'demo,act,run,attach:mr1,open:m1' }}
  template={inbox}
/>

<Story name="Nothing needs anyone" parameters={{ mocks: 'tabs:inbox' }} template={inbox} />

<Story
  name="The chats load"
  parameters={{
    mocks: 'lists-locked,reread-slow',
    start: false,
    setup: startingInWindow(() => void readAgain()),
  }}
  template={inbox}
/>

<Story
  name="The chats did not load"
  parameters={{ mocks: 'lists-locked', start: false, setup: startingInWindow() }}
  template={inbox}
/>

<Story
  name="Stop all asks first"
  play={async () => userEvent.click(await find('[data-inbox-stop-all]'))}
  template={inbox}
/>

<Story name="Narrow">
  {#snippet template(args)}
    <div class="flex h-[680px] w-[420px] flex-col"><InboxView tab={TAB} visible={args.visible} /></div>
  {/snippet}
</Story>
