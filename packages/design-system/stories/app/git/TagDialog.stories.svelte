<script module lang="ts">
  // A tag at a commit (TagDialog): its name, and with a message an annotated one; Create waits for a
  // name. At HEAD's commit and at an older one.
  import { defineMeta } from '@storybook/svelte-vite';
  import TagDialog from '$lib/components/git/dialogs/TagDialog.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, commits } from './atlas';

  const at = (index: number) => async () => {
    const repo = await atlas('tab');
    return { repo, commit: commits(repo)[index] ?? '' };
  };

  const { Story } = defineMeta({
    title: 'App/Git/TagDialog',
    component: TagDialog,
    render: template,
    parameters: { mocks: 'ref', setup: at(0) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <TagDialog open repo={loaded.repo as RepoState} commit={loaded.commit as string} onclose={() => {}} />
{/snippet}

<Story name="At HEAD" />
<Story name="At an older commit" parameters={{ setup: at(6) }} />
