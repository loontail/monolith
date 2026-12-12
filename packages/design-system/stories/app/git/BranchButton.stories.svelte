<script module lang="ts">
  // The Changes window's branch (BranchButton), after the window's name in its head: the branch's sign
  // and its whole name as far as the head has room, and a chevron that opens the branch menu under it.
  // Beside a chat and beside the Git tab; a detached HEAD by its commit's sign; no commit yet; a long
  // name in a narrow column; its menu open; while the checkout is read, its words alone.
  import { defineMeta } from '@storybook/svelte-vite';
  import BranchButton from '$lib/components/git/panel/BranchButton.svelte';
  import { panelContext } from '$lib/components/shell/panel';
  import { atlas, clicks } from './atlas';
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
    title: 'App/Git/BranchButton',
    component: BranchButton,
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
      <div class="flex-1"></div>
    </Column>
  </GitWindow>
{/snippet}

<Story name="Beside a chat" />
<Story name="Beside the Git tab" parameters={{ mocks: 'ref', setup: beside('tab') }} />
<Story name="Under the pointer" parameters={{ pseudo: { hover: '[data-git-branch="button"]' } }} />
<Story name="Focused" parameters={{ pseudo: { 'focus-visible': '[data-git-branch="button"]' } }} />
<Story name="Its menu open" play={clicks('[data-git-branch="button"]')} />
<Story name="A detached HEAD" parameters={{ mocks: `${CHAT},git-detached` }} />
<Story name="No commit yet" parameters={{ mocks: `${CHAT},git-unborn` }} />
<Story name="A long name, a narrow column" parameters={{ mocks: `${CHAT},git-long-names`, width: 280 }} />
<Story
  name="While it is read"
  parameters={{ mocks: `${CHAT},git-slow`, setup: async () => ({ context: panelContext() }) }}
/>
