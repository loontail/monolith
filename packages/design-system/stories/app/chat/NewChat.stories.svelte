<script module lang="ts">
  // New chat (the app's NewChat): the page's words over the field of signs, what is still missing
  // (FirstSteps), the composer with its project, account, model and mode; the same page when a start
  // is refused, the account is signed out, or the window is narrow.
  import { defineMeta } from '@storybook/svelte-vite';
  import NewChat from '$lib/components/NewChat.svelte';
  import { asInWindow } from '../shell/window';

  const { Story } = defineMeta({
    title: 'App/Chat/NewChat',
    component: NewChat,
    parameters: { mocks: 'ref,tabs:new=atlas', setup: asInWindow() },
  });
</script>

{#snippet page()}
  <div class="relative flex h-[700px] flex-col"><NewChat /></div>
{/snippet}

<Story name="A project's new chat" template={page} />

<Story name="First start: nothing yet" parameters={{ mocks: 'empty' }} template={page} />

<Story name="No program" parameters={{ mocks: 'empty,cli-missing' }} template={page} />

<Story
  name="The account is signed out"
  parameters={{ mocks: 'ref,tabs:new=atlas,acc-signedout' }}
  template={page}
/>

<Story
  name="The folder is not trusted"
  parameters={{ mocks: 'ref,tabs:new=atlas,proj-untrusted' }}
  template={page}
/>

<Story name="Narrow" parameters={{ mocks: 'ref,tabs:new=atlas' }}>
  {#snippet template()}
    <div class="relative flex h-[560px] w-[520px] flex-col"><NewChat /></div>
  {/snippet}
</Story>
