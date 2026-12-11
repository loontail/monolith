<script module lang="ts">
  // What stands in a file's Diff or History while git has no view of it (the app's GitState), and
  // why: reading, the file's root gone, each state of a folder git cannot read (with Create
  // repository where the file is in the project's own folder, Try again elsewhere), a folder the
  // workspace refuses (RefusedFolder), and git failing.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import GitState, { type GitFileState } from '$lib/components/file/GitState.svelte';

  const PROJECT = { kind: 'project' } as const;

  const { Story } = defineMeta({
    title: 'App/Files & viewers/GitState',
    component: GitState,
    args: {
      state: { kind: 'folder', folder: { state: 'none' } },
      projectId: 'atlas',
      root: PROJECT,
      onretry: fn(),
    },
    argTypes: { state: { control: 'object' } },
    // The states draw a page each: on an island as tall as a file's body.
    render: template,
    parameters: { mocks: 'ref', start: false },
  });

  const states = (s: GitFileState) => ({ state: s });
</script>

{#snippet template(args: {
  state: GitFileState;
  projectId: string | null;
  root: { kind: 'project' } | null;
  onretry: () => void;
})}
  <div class="flex flex-col" style:height="60vh"><GitState {...args} /></div>
{/snippet}

<Story name="No repository" />

<Story name="No repository, outside the project" args={{ root: null, projectId: null }} />

<Story name="Reading" args={states({ kind: 'reading' })} />

<Story name="Root gone" args={states({ kind: 'gone' })} />

<Story
  name="Not trusted"
  args={states({ kind: 'folder', folder: { state: 'notTrusted', path: 'C:\\src\\atlas' } })}
/>

<Story name="Git missing" args={states({ kind: 'folder', folder: { state: 'gitMissing' } })} />

<Story
  name="Git too old"
  args={states({ kind: 'folder', folder: { state: 'gitTooOld', found: '2.17.1' } })}
/>

<Story
  name="Broken"
  args={states({
    kind: 'folder',
    folder: { state: 'broken', code: 'damaged', detail: 'fatal: bad object HEAD (the index is damaged)' },
  })}
/>

<Story name="Refused" args={states({ kind: 'folder', folder: { state: 'refused', reason: 'dataRoot' } })} />

<Story
  name="Git failed"
  args={states({ kind: 'failed', message: 'git log exited with code 128: unknown revision' })}
/>
