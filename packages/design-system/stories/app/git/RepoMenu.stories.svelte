<script module lang="ts">
  // The menu of a project's checkouts (RepoMenu): each repository and worktree with its branch, the
  // one shown picked, why one cannot be read or needs a sign-in; the look through the folder that
  // stopped at its cap. Its trigger is its caller's (the Changes head's crumb, the Git head's name);
  // here a button, pressed as the keys press it.
  import { defineMeta } from '@storybook/svelte-vite';
  import RepoMenu from '$lib/components/git/RepoMenu.svelte';
  import { git } from '$lib/git';
  import { Button } from '../../../src';
  import { ATLAS, opens } from './atlas';

  const { Story } = defineMeta({
    title: 'App/Git/RepoMenu',
    component: RepoMenu,
    render: template,
    args: { where: 'tab', offset: 6, alignOffset: 0 },
    argTypes: { where: { control: 'inline-radio', options: ['tab', 'panel'] } },
    parameters: {
      mocks: 'ref,git-repos',
      setup: async () => {
        await git.ensure(ATLAS);
        return {};
      },
    },
    play: opens('[data-story-trigger]'),
  });
</script>

{#snippet template(args: { where?: 'tab' | 'panel'; offset: number; alignOffset: number })}
  <div class="h-[520px]">
    <RepoMenu
      projectId={ATLAS}
      where={args.where ?? 'tab'}
      offset={args.offset}
      alignOffset={args.alignOffset}
    >
      {#snippet trigger({ props })}
        <Button {...props} variant="ghost" size="sm" chevron data-story-trigger>atlas</Button>
      {/snippet}
    </RepoMenu>
  </div>
{/snippet}

<Story name="Six repositories" />
<Story name="The look stopped at its cap" parameters={{ mocks: 'ref,git-repos,git-partial' }} />
<Story name="One cannot be read" parameters={{ mocks: 'ref,git-repos,git-project-unreadable' }} />
<Story name="With worktrees" parameters={{ mocks: 'ref,git-worktree' }} />
