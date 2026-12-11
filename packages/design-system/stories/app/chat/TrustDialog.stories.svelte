<script module lang="ts">
  // The trust gate (the app's chat/TrustDialog) before the agent runs in a folder, over the dev
  // mocks: a folder that runs hooks and helpers, one trusted before with another fingerprint, one that
  // runs nothing on its own, one whose own apiKeyHelper refuses chats, one whose skills, commands and
  // agents run things, a send whose resume loads session mods, and Settings' review of a trusted one.
  // "Trust" settles before it takes a click; nothing here is trusted.
  import { defineMeta } from '@storybook/svelte-vite';
  import TrustDialog from '$lib/components/chat/TrustDialog.svelte';
  import { app, sessions } from '$lib/stores';
  import { until } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/TrustDialog',
    component: TrustDialog,
    parameters: { frame: 'bare' },
  });

  /** The gate for the first project, as a start there opens it. */
  const asked =
    (then: 'start' | 'send' | 'settings' = 'start', sessionId: string | null = null) =>
    async () => {
      await until(() => app.projects.length > 0);
      sessions.askTrust(app.projects[0]?.id ?? '', then, async () => undefined, sessionId);
      await until(() => sessions.trust?.status != null || sessions.trust?.error != null);
      return {};
    };
</script>

<Story name="A folder that runs things" parameters={{ mocks: 'trust', setup: asked() }} asChild>
  <TrustDialog />
</Story>

<Story name="Changed since trusted" parameters={{ mocks: 'trust-changed', setup: asked() }} asChild>
  <TrustDialog />
</Story>

<Story name="Runs nothing on its own" parameters={{ mocks: 'trust-empty', setup: asked() }} asChild>
  <TrustDialog />
</Story>

<Story name="Refused: its own key helper" parameters={{ mocks: 'trust-blocking', setup: asked() }} asChild>
  <TrustDialog />
</Story>

<Story name="Skills, commands and agents" parameters={{ mocks: 'trust-extensions', setup: asked() }} asChild>
  <TrustDialog />
</Story>

<Story
  name="A resume with session mods"
  parameters={{ mocks: 'trust,trust-mods', setup: asked('send', 'm3') }}
  asChild
>
  <TrustDialog />
</Story>

<Story name="Reviewed from Settings" parameters={{ mocks: 'demo', setup: asked('settings') }} asChild>
  <TrustDialog />
</Story>
