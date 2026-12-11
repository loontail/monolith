<script module lang="ts">
  // A file in the graph's place (CentreFile): its own head (the file's crumbs, Unified or Split, the
  // pills Edit, Blame and History, Close) over its diff (DiffView), its history (FileHistory) or, in
  // conflict, the merge tool (MergeTool). Not staged, staged, new, a commit's, as each kind of diff
  // the dev mocks have; at a narrow width its pills go into a menu.
  import { defineMeta } from '@storybook/svelte-vite';
  import CentreFile from '$lib/components/git/CentreFile.svelte';
  import { setSplit } from '$lib/git';
  import type { DiffSource } from '$lib/git/api';
  import type { CentreMode, RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, commits } from './atlas';
  import Sheet from './Sheet.svelte';

  const SESSION = 'crates/runtime/src/session.rs';

  const opened =
    (source: (repo: RepoState) => DiffSource, mode: CentreMode = 'diff', split = false) =>
    async () => {
      setSplit(split);
      const repo = await atlas('tab');
      repo.open(source(repo), mode);
      return { repo };
    };
  const unstaged = (path = SESSION) => opened(() => ({ kind: 'unstaged', path, from: null }));

  const { Story } = defineMeta({
    title: 'App/Git/CentreFile',
    component: CentreFile,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: unstaged() },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  {@const repo = loaded.repo as RepoState}
  <Sheet width={parameters.width as number | undefined}>
    {#if repo.centre}
      <CentreFile projectId={ATLAS} {repo} centre={repo.centre} onclose={() => repo.back()} />
    {/if}
  </Sheet>
{/snippet}

<Story name="Not staged" />
<Story
  name="Split"
  parameters={{ setup: opened(() => ({ kind: 'unstaged', path: SESSION, from: null }), 'diff', true) }}
/>
<Story
  name="Staged"
  parameters={{ setup: opened(() => ({ kind: 'staged', path: 'README.md', from: null })) }}
/>
<Story
  name="A new file"
  parameters={{ setup: opened(() => ({ kind: 'untracked', path: 'crates/runtime/tests/resize.rs' })) }}
/>
<Story
  name="A commit's"
  parameters={{
    setup: opened((repo) => ({ kind: 'commit', id: commits(repo)[0] ?? '', path: SESSION, from: null })),
  }}
/>
<Story
  name="Its history"
  parameters={{ setup: opened(() => ({ kind: 'work', path: SESSION, from: null }), 'history') }}
/>
<Story
  name="A conflict"
  parameters={{ mocks: 'ref,git-conflict', setup: opened(() => ({ kind: 'conflict', path: SESSION })) }}
/>
<Story
  name="A picture"
  parameters={{
    mocks: 'ref,git-diff-states',
    setup: opened(() => ({ kind: 'staged', path: 'docs/logo.png', from: null })),
  }}
/>
<Story
  name="A binary file"
  parameters={{
    mocks: 'ref,git-diff-states',
    setup: opened(() => ({ kind: 'unstaged', path: 'assets/build.bin', from: null })),
  }}
/>
<Story
  name="A submodule"
  parameters={{
    mocks: 'ref,git-diff-states',
    setup: opened(() => ({ kind: 'unstaged', path: 'proto', from: null })),
  }}
/>
<Story name="Twenty thousand lines" parameters={{ mocks: 'ref,git-diff-big' }} />
<Story name="Code of every kind" parameters={{ mocks: 'ref,git-diff-code' }} />
<Story name="Narrow" parameters={{ width: 460 }} />
