<script module lang="ts">
  // The step in front of every external link (the app's LinkDialog), over the dev mocks: an address
  // that opens in the system browser or here, a plain http one, a long one, and one a page's own
  // menu sent to the system browser. Each opens only after a click.
  import { defineMeta } from '@storybook/svelte-vite';
  import LinkDialog from '$lib/components/LinkDialog.svelte';
  import { links } from '$lib/stores';
  import { until } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/LinkDialog',
    component: LinkDialog,
    parameters: { frame: 'bare' },
  });

  /** The dialog for `url`, as a click on a link of a chat asks it (`pane`: one a page could show). */
  const asked =
    (url: string, pane = true) =>
    async () => {
      links.request(url, { pane });
      await until(() => links.here !== 'no' || links.problem !== null, 2_000);
      return {};
    };
</script>

<Story
  name="A secure address"
  parameters={{ mocks: 'ref', setup: asked('https://docs.rs/portable-pty/latest/portable_pty/') }}
  asChild
>
  <LinkDialog />
</Story>

<Story
  name="A plain http address"
  parameters={{ mocks: 'ref', setup: asked('http://localhost:5173/settings') }}
  asChild
>
  <LinkDialog />
</Story>

<Story
  name="A long address"
  parameters={{
    mocks: 'ref',
    setup: asked(
      'https://github.com/example-org/example-repository/blob/0123456789abcdef0123456789abcdef01234567/crates/monolith-pty/src/session.rs?plain=1#L120-L148',
    ),
  }}
  asChild
>
  <LinkDialog />
</Story>

<Story
  name="The system browser only"
  parameters={{ mocks: 'ref', setup: asked('https://example.com/report', false) }}
  asChild
>
  <LinkDialog />
</Story>

<Story name="A port of its own" parameters={{ mocks: 'ref', setup: asked('http://localhost:5173/') }} asChild>
  <LinkDialog />
</Story>

<Story
  name="No browser engine here"
  parameters={{ mocks: 'ref,browser-off', setup: asked('https://docs.rs/') }}
  asChild
>
  <LinkDialog />
</Story>

<Story
  name="Cannot be opened: a script"
  parameters={{ mocks: 'ref', setup: asked(['javascript', 'alert(1)'].join(':')) }}
  asChild
>
  <LinkDialog />
</Story>

<Story
  name="Cannot be opened: a name and password"
  parameters={{ mocks: 'ref', setup: asked('https://user:secret@example.com/') }}
  asChild
>
  <LinkDialog />
</Story>
