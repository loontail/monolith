<script module lang="ts">
  // The Changes window's repository beside a chat (ChangesRepo, a RepoButton at the head's end, before
  // ⋯): its sign and name, a chevron and the chats' pick where the project has several repositories
  // or worktrees. One repository; several, the menu open; a worktree; a narrow column, where its name
  // gives way to its sign. Beside the Git tab it is nothing: the graph's head names the repository.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChangesActions from '$lib/components/git/panel/ChangesActions.svelte';
  import BranchButton from '$lib/components/git/panel/BranchButton.svelte';
  import ChangesRepo from '$lib/components/git/panel/ChangesRepo.svelte';
  import { panelContext } from '$lib/components/shell/panel';
  import { atlas, opens } from './atlas';
  import Column from './Column.svelte';
  import GitWindow from './GitWindow.svelte';

  /** Beside a chat: the chat's checkout. */
  const CHAT = 'ref,open:done,tabs:git=atlas+chat';

  const beside =
    (where: 'tab' | 'panel' = 'panel') =>
    async () => {
      await atlas(where, false);
      return { context: panelContext() };
    };

  const { Story } = defineMeta({
    title: 'App/Git/ChangesRepo',
    component: ChangesRepo,
    render: template,
    parameters: { frame: 'bare', mocks: CHAT, setup: beside() },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  {@const context = loaded.context as ReturnType<typeof panelContext>}
  <GitWindow>
    <div class="flex-1 surface-sheet" data-island></div>
    <Column title="Changes" width={(parameters.width as number | undefined) ?? 392}>
      {#snippet page()}<BranchButton {context} />{/snippet}
      {#snippet end()}<ChangesRepo {context} />{/snippet}
      {#snippet actions()}<ChangesActions {context} />{/snippet}
      <div class="flex-1"></div>
    </Column>
  </GitWindow>
{/snippet}

<Story name="One repository" />
<Story name="Several repositories" parameters={{ mocks: `${CHAT},git-repos` }} />
<Story
  name="Several, under the pointer"
  parameters={{ mocks: `${CHAT},git-repos`, pseudo: { hover: '[data-git-repository="picker"]' } }}
/>
<Story
  name="Several, the menu open"
  parameters={{ mocks: `${CHAT},git-repos` }}
  play={opens('[data-git-repository="picker"]')}
/>
<Story name="A worktree" parameters={{ mocks: `${CHAT},git-worktree` }} />
<Story name="A narrow column" parameters={{ mocks: `${CHAT},git-repos`, width: 300 }} />
<Story name="Beside the Git tab: nothing" parameters={{ mocks: 'ref', setup: beside('tab') }} />
