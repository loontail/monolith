<script module lang="ts">
  // The side bar (the app's SideBar), on the frame, over the dev mocks: the switcher of the project in
  // view (ProjectSwitch) with its list of projects (SwitchList) and its menu (ProjectItems); New chat,
  // Search and Inbox; the project's chats (SideList, a ChatRow each) with the notices at their foot;
  // Settings at the foot. As high as a window.
  import { defineMeta } from '@storybook/svelte-vite';
  import { userEvent } from 'storybook/test';
  import SideBar from '$lib/components/shell/SideBar.svelte';
  import { asInWindow, find, startingInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/SideBar',
    component: SideBar,
    parameters: {
      frame: 'frame',
      setup: asInWindow(),
      covers: [
        '$lib/components/shell/ProjectSwitch.svelte',
        '$lib/components/shell/SwitchList.svelte',
        '$lib/components/shell/ProjectItems.svelte',
        '$lib/components/shell/SideList.svelte',
        '$lib/components/shell/ChatRow.svelte',
      ],
    },
  });

  const SWITCH = '[data-side-bar] [data-side-row="project"]';

  /** A click on the switcher: the list of projects opens. */
  async function openList(): Promise<void> {
    await userEvent.click(await find(SWITCH));
    await find('[data-project-switch]');
  }

  /** A right click on the switcher: the project's menu. */
  async function openMenu(): Promise<void> {
    await userEvent.pointer({ keys: '[MouseRight]', target: await find(SWITCH) });
    await find('[role="menu"]');
  }

  /** The menu's Rename: the name is a field in the switcher. */
  async function rename(): Promise<void> {
    await openMenu();
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.trim().startsWith('Rename'),
    );
    if (item) await userEvent.click(item);
    await find('[data-project-name-field]');
  }
</script>

{#snippet side()}
  <div class="flex h-[720px]"><SideBar /></div>
{/snippet}

<Story name="A project and its chats" parameters={{ mocks: 'ref,open:done' }} template={side} />

<Story name="Chats in every state" parameters={{ mocks: 'sidebar-states,unseen:m3' }} template={side} />

<Story name="Archived and branched chats" parameters={{ mocks: 'demo,archived,branched' }} template={side} />

<Story name="No project yet" parameters={{ mocks: 'empty' }} template={side} />

<Story
  name="The chats load"
  parameters={{ mocks: 'ref,chats-slow', start: false, setup: startingInWindow() }}
  template={side}
/>

<Story
  name="The chats did not load"
  parameters={{ mocks: 'ref,lists-locked', start: false, setup: startingInWindow() }}
  template={side}
/>

<Story name="A long list" parameters={{ mocks: 'many' }} template={side} />

<Story name="Notices at the foot" parameters={{ mocks: 'ref,open:done,errors:2' }} template={side} />

<Story name="The list of projects" parameters={{ mocks: 'ref,open:done' }} play={openList} template={side} />

<Story
  name="The list of projects, pinned and many"
  parameters={{ mocks: 'ref,open:done,proj-pins,proj-many' }}
  play={openList}
  template={side}
/>

<Story name="The project's menu" parameters={{ mocks: 'ref,open:done' }} play={openMenu} template={side} />

<Story
  name="The menu of a project not pinned"
  parameters={{ mocks: 'demo' }}
  play={openMenu}
  template={side}
/>

<Story name="Renaming the project" parameters={{ mocks: 'ref,open:done' }} play={rename} template={side} />
