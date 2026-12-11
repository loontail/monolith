<script module lang="ts">
  // The Context panel (the app's context/ContextView, its page menu in the head) beside its chat,
  // over the dev mocks: its home with the context's space, Loaded (plugins, skills, servers, hooks)
  // with a detail open, the Log and the Session pages, a chat that loaded nothing yet, a settings file
  // that is not valid JSON, a server's sign-in, and low context.
  import { defineMeta } from '@storybook/svelte-vite';
  import ContextPageMenu from '$lib/components/context/ContextPageMenu.svelte';
  import ContextView from '$lib/components/context/ContextView.svelte';
  import PanelPage from './PanelPage.svelte';
  import { chatSetup, click, settle, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/ContextView',
    component: ContextView,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/context/ContextHome.svelte',
        '$lib/components/context/SpaceBar.svelte',
        '$lib/components/context/Swatch.svelte',
        '$lib/components/context/LoadedPage.svelte',
        '$lib/components/context/LogPage.svelte',
        '$lib/components/context/LogFilter.svelte',
        '$lib/components/context/SessionPage.svelte',
        '$lib/components/context/KeyValues.svelte',
        '$lib/components/context/ServerDetail.svelte',
        '$lib/components/context/PluginDetail.svelte',
        '$lib/components/context/SkillDetail.svelte',
        '$lib/components/context/HookDetail.svelte',
        '$lib/components/context/SignInInline.svelte',
      ],
    },
  });

  const EXT = 'demo,ext,open:m1';
  type Play = { canvasElement: HTMLElement };

  /** Opens the item of Loaded `item` (`server:docs`), then presses what `then` finds. */
  const detail =
    (item: string, then?: string, group?: string) =>
    async ({ canvasElement }: Play) => {
      if (group) await click(canvasElement, `[data-group="${group}"] button[aria-expanded="false"]`);
      await click(canvasElement, `[data-item="${item}"]`);
      await settle(300);
      if (then) await click(canvasElement, then);
      await settle(then ? 1_200 : 400);
    };
</script>

{#snippet panel(_args: unknown, context: { loaded: Record<string, unknown> })}
  {@const shown = context.loaded as unknown as ShownChat}
  {@const ctx = { projectId: shown.chat.session.projectId, chat: shown.chat, session: shown.session }}
  <PanelPage chat={shown.chat} title="Context">
    {#snippet page()}<ContextPageMenu context={ctx} />{/snippet}
    {#snippet view()}<ContextView context={ctx} />{/snippet}
  </PanelPage>
{/snippet}

<Story name="Home" parameters={{ mocks: `${EXT},panel:context`, setup: chatSetup('m1') }} template={panel} />

<Story
  name="Home, context runs low"
  parameters={{ mocks: 'demo,usage-near,open:m1,panel:context', setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="Loaded"
  parameters={{ mocks: `${EXT},panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="Loaded, servers pending"
  parameters={{ mocks: `${EXT},ext-pending,panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="A server"
  parameters={{ mocks: `${EXT},panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
  play={detail('server:issue-tracker')}
/>

<Story
  name="A server's sign-in"
  parameters={{ mocks: `${EXT},panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
  play={detail('server:docs', '[data-server-action="signIn"]')}
/>

<Story
  name="A server's sign-in failed"
  parameters={{ mocks: `${EXT},ext-signin-fail,panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
  play={detail('server:docs', '[data-server-action="signIn"]')}
/>

<Story
  name="A plugin that failed"
  parameters={{ mocks: `${EXT},panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
  play={detail('plugin:broken-kit@market', undefined, 'plugins')}
/>

<Story
  name="A skill"
  parameters={{ mocks: `${EXT},panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
  play={detail('skill:release-notes')}
/>

<Story
  name="A hook"
  parameters={{ mocks: `${EXT},panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
  play={detail('hook:h-format')}
/>

<Story
  name="A settings file that is not JSON"
  parameters={{ mocks: `${EXT},ctx-problem,panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="Its process ended"
  parameters={{ mocks: `${EXT},ctx-exited,panel:context=loaded`, setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="Nothing loaded yet"
  parameters={{ mocks: 'demo,open:m2,panel:context=loaded', setup: chatSetup('m2') }}
  template={panel}
/>

<Story
  name="Log"
  parameters={{ mocks: `${EXT},panel:context=log`, setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="Log, a long one"
  parameters={{ mocks: `${EXT},ctx-log-long,panel:context=log`, setup: chatSetup('m1') }}
  template={panel}
/>

<Story
  name="Session"
  parameters={{ mocks: `${EXT},panel:context=session`, setup: chatSetup('m1') }}
  template={panel}
/>
