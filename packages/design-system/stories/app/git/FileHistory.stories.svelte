<script module lang="ts">
  // The commits that changed a file (FileHistory), in the graph's place: its lanes, message and when
  // (a row each, FileHistoryRow), the lanes' scroll where they are more than room. From HEAD and from
  // a commit; a file of a long history, read a part at a time.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileHistory from '$lib/components/git/FileHistory.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, commits } from './atlas';
  import Sheet from './Sheet.svelte';

  const read =
    (rev: (repo: RepoState) => string | null = () => null) =>
    async () => {
      const repo = await atlas('tab');
      return { repo, rev: rev(repo) };
    };

  const { Story } = defineMeta({
    title: 'App/Git/FileHistory',
    component: FileHistory,
    render: template,
    args: { path: 'crates/runtime/src/session.rs' },
    argTypes: { path: { control: 'text' } },
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: read(),
      covers: ['$lib/components/git/FileHistoryRow.svelte'],
    },
  });
</script>

{#snippet template(args: { path: string }, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet>
    <div class="flex min-h-0 flex-1 flex-col">
      <FileHistory
        repoId={(loaded.repo as RepoState).id}
        path={args.path}
        rev={loaded.rev as string | null}
        onpick={() => {}}
      />
    </div>
  </Sheet>
{/snippet}

<Story name="From HEAD" />
<Story name="From a commit" parameters={{ setup: read((repo) => commits(repo)[3] ?? null) }} />
<Story name="README.md" args={{ path: 'README.md' }} />
<Story name="A long history" parameters={{ mocks: 'ref,git-history' }} />
<Story name="Fourteen lanes" parameters={{ mocks: 'ref,git-lanes' }} />
<Story name="Slow to read" parameters={{ mocks: 'ref,slow' }} />
