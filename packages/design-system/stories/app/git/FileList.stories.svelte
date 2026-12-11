<script module lang="ts">
  // A card of changed files (FileList): the groups of the Changes pane, the files of a commit or a
  // stash. Each row the file's status letter, its icon, its name and folder, its counts, and its
  // button (Stage, Unstage) with Edit beside it under the pointer; a selected row; compact rows (a
  // commit's, with no actions); a long list that scrolls on its own, its last row what is not
  // listed. The files are the dev mocks' changes of the atlas.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileList from '$lib/components/git/FileList.svelte';
  import type { ChangeEntry } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { Minus, Pencil, Plus } from '../../../src/icons';
  import { atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const stage = (entry: ChangeEntry) => ({ label: 'Stage', icon: Plus, onclick: () => void entry });
  const unstage = () => ({ label: 'Unstage', icon: Minus, onclick: () => {} });
  const edit = () => ({ label: 'Edit', icon: Pencil, onclick: () => {} });

  const { Story } = defineMeta({
    title: 'App/Git/FileList',
    component: FileList,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: async () => ({ repo: await atlas('panel', false) }),
    },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  {@const repo = loaded.repo as RepoState}
  {@const first = repo.groups.changes[0] ?? repo.groups.staged[0]}
  <Sheet width={392}>
    <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1.5 py-2">
      {#if repo.groups.conflicts.length > 0}
        <FileList
          label="Conflicts"
          entries={repo.groups.conflicts}
          selected={() => false}
          onopen={() => {}}
          first
          multiple
        />
      {/if}
      <FileList
        label="Not staged"
        entries={repo.groups.changes}
        selected={(e) => e === first}
        action={stage}
        {edit}
        onopen={() => {}}
        first={repo.groups.conflicts.length === 0}
        multiple
        fill={parameters.fill as number | undefined}
        more={parameters.more as string | undefined}
      />
      <FileList
        label="Staged"
        entries={repo.groups.staged}
        selected={() => false}
        action={unstage}
        onopen={() => {}}
      />
      {#if parameters.compact}
        <FileList label="Of a commit" entries={repo.files} selected={() => false} onopen={() => {}} compact />
      {/if}
    </div>
  </Sheet>
{/snippet}

<Story name="Not staged and staged" />
<Story name="Compact, a commit's" parameters={{ compact: true }} />
<Story name="Conflicts" parameters={{ mocks: 'ref,git-conflict' }} />
<Story
  name="Long, filling the pane"
  parameters={{ mocks: 'ref,git-many', fill: 7, more: '2 600 more files' }}
/>
<Story name="Long names in deep folders" parameters={{ mocks: 'ref,git-split', fill: 7 }} />
<Story name="A picture, a binary and a submodule" parameters={{ mocks: 'ref,git-diff-states' }} />
