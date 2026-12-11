<script module lang="ts">
  // The step in front of every external link (the app's LinkDialog): the whole address, then the
  // system browser or Monolith's own, each only after a click; "Open here" not offered where the page
  // would not show; a link that cannot be opened at all says why.
  import { defineMeta } from '@storybook/svelte-vite';
  import LinkDialog from '$lib/components/LinkDialog.svelte';
  import { links } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Chat/LinkDialog',
    component: LinkDialog,
    parameters: { frame: 'bare', mocks: 'ref,open:done' },
  });

  /** A click on a link: in a chat (`pane`: Monolith's browser may show it) or a page's own menu. */
  const clicked =
    (url: string, pane = true) =>
    async () => {
      links.request(url, { pane });
      return {};
    };
</script>

{#snippet dialog()}
  <div class="h-screen"><LinkDialog /></div>
{/snippet}

<Story
  name="A link in a chat"
  parameters={{ setup: clicked('https://docs.rs/portable-pty/latest/portable_pty/') }}
  template={dialog}
/>

<Story
  name="Only the system browser"
  parameters={{ setup: clicked('https://github.com/atlas/runtime/pull/42', false) }}
  template={dialog}
/>

<Story
  name="A long address"
  parameters={{
    setup: clicked(
      'https://example.com/a/very/long/path/that/goes/on/and/on/with/every/folder/of/the/repository?query=resize&tab=files&page=4#section-12-the-last-one',
    ),
  }}
  template={dialog}
/>

<Story name="A port of its own" parameters={{ setup: clicked('http://localhost:5173/') }} template={dialog} />

<Story
  name="No browser engine here"
  parameters={{ mocks: 'ref,open:done,browser-off', setup: clicked('https://docs.rs/') }}
  template={dialog}
/>

<Story
  name="Cannot be opened: a script"
  parameters={{ setup: clicked(['javascript', 'alert(1)'].join(':')) }}
  template={dialog}
/>

<Story
  name="Cannot be opened: a name and password"
  parameters={{ setup: clicked('https://user:secret@example.com/') }}
  template={dialog}
/>
