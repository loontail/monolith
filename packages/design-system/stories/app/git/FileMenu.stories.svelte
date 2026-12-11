<script module lang="ts">
  // The menu of a changed file (FileMenu), as a right click on its row of the changes opens it: open
  // it, its diff, its history and Blame; stage, unstage, discard, stash it; ignore it, its folder or
  // its kind; copy its path; reveal it. A file not staged, a new one, a staged one, several selected,
  // one in conflict.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileMenu from '$lib/components/git/FileMenu.svelte';
  import type { ChangeEntry } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';
  import OpenMenu from './OpenMenu.svelte';

  const on = (pick: (files: readonly ChangeEntry[]) => readonly ChangeEntry[]) => async () => {
    const repo = await atlas('panel', false);
    const entries = pick(repo.files);
    return { repo, entry: entries[0], entries };
  };
  const named = (name: string) => (files: readonly ChangeEntry[]) =>
    files.filter((f) => f.path.endsWith(name)).slice(0, 1);

  const { Story } = defineMeta({
    title: 'App/Git/FileMenu',
    component: FileMenu,
    render: template,
    args: { where: 'panel' },
    argTypes: {
      where: { control: 'inline-radio', options: ['panel', 'tab'] },
    },
    parameters: { mocks: 'ref', setup: on(named('session.rs')) },
  });
</script>

{#snippet template(args: { where?: 'panel' | 'tab' }, { loaded }: { loaded: Record<string, unknown> })}
  {@const entry = loaded.entry as ChangeEntry}
  <div class="h-[560px]">
    <OpenMenu label={entry.path}>
      <FileMenu
        projectId={ATLAS}
        repo={loaded.repo as RepoState}
        where={args.where ?? 'panel'}
        {entry}
        entries={loaded.entries as ChangeEntry[]}
      />
    </OpenMenu>
  </div>
{/snippet}

<Story name="Not staged" />
<Story name="In the Git tab" args={{ where: 'tab' }} />
<Story name="A new file" parameters={{ setup: on(named('resize.rs')) }} />
<Story name="Staged" parameters={{ setup: on(named('README.md')) }} />
<Story name="Several selected" parameters={{ setup: on((files) => files.slice(0, 3)) }} />
<Story name="In conflict" parameters={{ mocks: 'ref,git-conflict' }} />
