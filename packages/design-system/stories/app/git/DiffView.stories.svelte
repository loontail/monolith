<script module lang="ts">
  // The diff of a file (DiffView): its hunks as rows, unified or split, its tools in a strip over
  // each hunk (`tools: 'strip'`: stage, unstage or discard a hunk or the lines picked, LineStrip) or
  // in a bar, or none; a picture's two sides (ImageDiff), a submodule's two commits (SubmoduleDiff), a
  // binary file, and a long one drawn as it is seen. As the Git tab and a file's Diff have it.
  import { defineMeta } from '@storybook/svelte-vite';
  import DiffView from '$lib/components/git/DiffView.svelte';
  import type { DiffSource } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const SESSION: DiffSource = { kind: 'unstaged', path: 'crates/runtime/src/session.rs', from: null };

  const { Story } = defineMeta({
    title: 'App/Git/DiffView',
    component: DiffView,
    render: template,
    args: { layout: 'unified', tools: 'strip', source: SESSION },
    argTypes: {
      layout: { control: 'inline-radio', options: ['unified', 'split'] },
      tools: { control: 'inline-radio', options: ['strip', 'bar', 'none'] },
      source: { control: 'object' },
    },
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: async () => ({ repo: await atlas('tab', false) }),
      covers: [
        '$lib/components/git/ImageDiff.svelte',
        '$lib/components/git/SubmoduleDiff.svelte',
        '$lib/components/git/LineStrip.svelte',
      ],
    },
  });
</script>

{#snippet template(
  args: { layout?: 'unified' | 'split'; tools?: 'strip' | 'bar' | 'none'; source: DiffSource },
  { loaded }: { loaded: Record<string, unknown> },
)}
  <Sheet>
    <div class="flex min-h-0 flex-1 flex-col">
      <DiffView
        repoId={(loaded.repo as RepoState).id}
        source={args.source}
        layout={args.layout}
        tools={args.tools}
      />
    </div>
  </Sheet>
{/snippet}

<Story name="Unified, its hunks' tools" />
<Story name="Split" args={{ layout: 'split' }} />
<Story name="Tools in a bar" args={{ tools: 'bar' }} />
<Story name="No tools" args={{ tools: 'none' }} />
<Story name="Staged" args={{ source: { kind: 'staged', path: 'README.md', from: null } }} />
<Story name="A new file" args={{ source: { kind: 'untracked', path: 'crates/runtime/tests/resize.rs' } }} />
<Story
  name="A picture"
  args={{ source: { kind: 'staged', path: 'docs/logo.png', from: null } }}
  parameters={{ mocks: 'ref,git-diff-states' }}
/>
<Story
  name="A binary file"
  args={{ source: { kind: 'unstaged', path: 'assets/build.bin', from: null } }}
  parameters={{ mocks: 'ref,git-diff-states' }}
/>
<Story
  name="A submodule"
  args={{ source: { kind: 'unstaged', path: 'proto', from: null } }}
  parameters={{ mocks: 'ref,git-diff-states' }}
/>
<Story name="Twenty thousand lines" parameters={{ mocks: 'ref,git-diff-big' }} />
<Story name="Code of every kind" parameters={{ mocks: 'ref,git-diff-code' }} />
<Story
  name="Code of every kind, split"
  args={{ layout: 'split' }}
  parameters={{ mocks: 'ref,git-diff-code' }}
/>
<Story name="Slow to read" parameters={{ mocks: 'ref,slow' }} />
