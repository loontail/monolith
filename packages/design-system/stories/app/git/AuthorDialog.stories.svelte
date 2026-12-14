<script module lang="ts">
  // Edit author of a Git profile (AuthorDialog): the name and the e-mail its commits carry, a label
  // over each field, and under the title where they are written. Of each profile of the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import AuthorDialog from '$lib/components/git-profiles/AuthorDialog.svelte';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { profileAt } from './profiles';

  const { Story } = defineMeta({
    title: 'App/Git/AuthorDialog',
    component: AuthorDialog,
    render: template,
    parameters: { mocks: 'ref', setup: profileAt(0) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <AuthorDialog open profile={loaded.profile as GitProfileView} onclose={() => {}} />
{/snippet}

<Story name="Personal" />
<Story name="Work, in several repositories" parameters={{ setup: profileAt(1) }} />
