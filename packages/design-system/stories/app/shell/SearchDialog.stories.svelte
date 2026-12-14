<script module lang="ts">
  // Search (the app's SearchDialog, Ctrl+K): the command bar over the window, one list (SearchList)
  // for chats, files, commands and settings, by scope; what the words find, what nothing finds, the
  // messages searched for a while or not at all. The list alone too, on an island.
  import { defineMeta } from '@storybook/svelte-vite';
  import SearchDialog from '$lib/components/shell/SearchDialog.svelte';
  import SearchList from '$lib/components/shell/SearchList.svelte';
  import { ui } from '$lib/stores';
  import type { SearchScope } from '$lib/stores/ui.svelte';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/SearchDialog',
    component: SearchDialog,
    parameters: { frame: 'bare', mocks: 'ref,open:done' },
  });

  /** Search, open on these words in this scope. */
  const searching = (query = '', scope: SearchScope = 'all') => asInWindow(() => ui.openSearch(query, scope));
</script>

{#snippet dialog()}
  <div class="h-screen"><SearchDialog /></div>
{/snippet}

<Story name="Open, nothing typed" parameters={{ setup: searching() }} template={dialog} />

<Story name="What the words find" parameters={{ setup: searching('resize') }} template={dialog} />

<Story name="Chats only" parameters={{ setup: searching('resize', 'chats') }} template={dialog} />

<Story name="Files" parameters={{ setup: searching('session', 'files') }} template={dialog} />

<Story name="Commands" parameters={{ setup: searching('>') }} template={dialog} />

<Story name="Settings" parameters={{ setup: searching('theme', 'settings') }} template={dialog} />

<Story name="Nothing found" parameters={{ setup: searching('nothing of this kind') }} template={dialog} />

<Story
  name="The messages are searched for a while"
  parameters={{ mocks: 'ref,open:done,search-slow', setup: searching('tray') }}
  template={dialog}
/>

<Story
  name="The messages could not be searched"
  parameters={{ mocks: 'ref,open:done,search-fails', setup: searching('tray') }}
  template={dialog}
/>

<Story
  name="Long words"
  parameters={{
    setup: searching('a chat whose words go on far longer than the field has room for, and on'),
  }}
  template={dialog}
/>

<Story name="The list alone" parameters={{ frame: 'island', setup: searching('resize') }}>
  {#snippet template()}
    <div class="w-[640px]"><SearchList onopened={() => undefined} /></div>
  {/snippet}
</Story>
