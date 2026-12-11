<script module lang="ts">
  // New chat (the app's NewChat) under its head, as its tab shows it, over the dev mocks: a project
  // of the approved picture, where it starts (the branch or a worktree), the plates' menus, an
  // account that is signed out, a project whose folder is missing, the `/` list, a narrow window.
  import { defineMeta } from '@storybook/svelte-vite';
  import NewChat from '$lib/components/NewChat.svelte';
  import ChatHead from '$lib/components/chat/header/ChatHead.svelte';
  import { app } from '$lib/stores';
  import { find, press, settle, type, until } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/NewChat',
    component: NewChat,
    parameters: {
      frame: 'bare',
      setup: async () => {
        await until(() => app.projects.length > 0);
        return {};
      },
      covers: [
        '$lib/components/composer/PromptBox.svelte',
        '$lib/components/composer/StartMenu.svelte',
        '$lib/components/composer/ModelMenu.svelte',
        '$lib/components/composer/PermissionMenu.svelte',
        '$lib/components/composer/SlashList.svelte',
        '$lib/components/bypass/BypassConfirm.svelte',
      ],
    },
  });

  const NEW = 'ref,open:working,tabs:git=atlas+new=atlas';
  type Play = { canvasElement: HTMLElement };

  /** Opens a plate's menu: `start`, `model` or `mode`. */
  const plate =
    (which: 'start' | 'model' | 'mode') =>
    async ({ canvasElement }: Play) => {
      await press(canvasElement, `[data-chip="${which}"]`);
      await settle(400);
    };
</script>

{#snippet page()}
  <div class="flex h-screen surface-window p-2">
    <div class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden surface-sheet" data-island>
      <div class="relative flex h-full min-h-0 flex-col" data-pane>
        <ChatHead chat={null} over />
        <NewChat />
      </div>
    </div>
  </div>
{/snippet}

{#snippet narrow()}
  <div class="flex h-screen surface-window p-2">
    <div
      class="relative flex min-h-0 max-w-state-details flex-1 flex-col overflow-hidden surface-sheet"
      data-island
    >
      <div class="relative flex h-full min-h-0 flex-col" data-pane>
        <ChatHead chat={null} over />
        <NewChat />
      </div>
    </div>
  </div>
{/snippet}

<Story name="A project" parameters={{ mocks: NEW }} template={page} />

<Story name="Narrow" parameters={{ mocks: NEW }} template={narrow} />

<Story name="Where it starts" parameters={{ mocks: 'worktree' }} template={page} play={plate('start')} />

<Story name="Model menu" parameters={{ mocks: NEW }} template={page} play={plate('model')} />

<Story name="Permission mode menu" parameters={{ mocks: NEW }} template={page} play={plate('mode')} />

<Story
  name="Bypass asks first"
  parameters={{ mocks: NEW }}
  template={page}
  play={async ({ canvasElement }: Play) => {
    await plate('mode')({ canvasElement });
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((r) =>
      /^Bypass/u.test(r.textContent?.trim() ?? ''),
    );
    row?.click();
    await settle(600);
  }}
/>

<Story
  name="Slash commands"
  parameters={{ mocks: NEW }}
  template={page}
  play={async ({ canvasElement }: Play) => {
    await find(canvasElement, '[data-composer-root] textarea');
    await settle(300);
    await type(canvasElement, '/');
    await settle(500);
  }}
/>

<Story name="Its account signed out" parameters={{ mocks: `${NEW},acc-signedout` }} template={page} />

<Story name="Its folder is missing" parameters={{ mocks: `${NEW},proj-missing` }} template={page} />

<Story name="A model the catalog does not list" parameters={{ mocks: `${NEW},unlisted` }} template={page} />

<Story name="No project yet" parameters={{ mocks: 'empty,tabs:new' }} template={page} />

<Story name="No program" parameters={{ mocks: 'empty,cli-missing,tabs:new' }} template={page} />

<Story name="Its folder is not trusted" parameters={{ mocks: `${NEW},proj-untrusted` }} template={page} />
