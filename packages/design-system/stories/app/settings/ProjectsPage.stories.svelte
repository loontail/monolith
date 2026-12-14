<script module lang="ts">
  // Settings > Projects (the app's ProjectsPage): the projects as a list, and the chosen one's page
  // (the app's ProjectDetail): its head, its Git profile, what its new worktrees get, its browser
  // profile, its trust with the folders of other users its git may work in, and its folders. Over the dev
  // mocks of the approved picture: every state of a project the mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProjectsPage from '$lib/components/settings/projects/ProjectsPage.svelte';
  import { ui } from '$lib/stores';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProjectsPage',
    component: ProjectsPage,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      covers: [
        '$lib/components/settings/projects/ProjectDetail.svelte',
        '$lib/components/settings/projects/ProjectGitCard.svelte',
        '$lib/components/settings/projects/ProjectWorktreeCard.svelte',
        '$lib/components/settings/projects/ProjectBrowserCard.svelte',
        '$lib/components/settings/projects/ForeignFolderRow.svelte',
      ],
    },
  });

  /** The page at a project. */
  const at = (project: string, flags = '') => ({
    mocks: `ref${flags}`,
    setup: () => {
      ui.openSettings('projects', { project });
      return {};
    },
  });
</script>

{#snippet page()}<Pane><ProjectsPage /></Pane>{/snippet}

<Story name="Projects" template={page} />
<Story name="Narrow window" asChild><Pane narrow><ProjectsPage /></Pane></Story>
<Story name="Another project" parameters={at('billing-api')} template={page} />
<Story name="Its folder was moved" parameters={{ mocks: 'ref,proj-missing' }} template={page} />
<Story name="Many projects" parameters={{ mocks: 'ref,proj-many' }} template={page} />
<Story name="Folders of its own" parameters={{ mocks: 'ref,proj-folders' }} template={page} />
<Story name="A folder of another user" parameters={{ mocks: 'ref,git-trusted-folder' }} template={page} />
<Story name="Not trusted" parameters={{ mocks: 'ref,proj-untrusted' }} template={page} />
<Story name="Trust not read" parameters={{ mocks: 'ref,proj-unread' }} template={page} />
<Story name="Trust read for a while" parameters={{ mocks: 'ref,proj-slow' }} template={page} />
<Story name="New worktrees get nothing" parameters={{ mocks: 'ref,worktree-setup-none' }} template={page} />
<Story
  name="New worktrees: read for a while"
  parameters={{ mocks: 'ref,worktree-setup-slow' }}
  template={page}
/>
<Story name="New worktrees: not read" parameters={{ mocks: 'ref,worktree-setup-failed' }} template={page} />
<Story name="Pinned projects" parameters={{ mocks: 'ref,proj-pins' }} template={page} />
<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }} template={page} />
