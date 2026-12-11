<script module lang="ts">
  // The menu of a ref (RefMenu), as a right click on its row of the refs opens it: of HEAD's branch,
  // another local branch (Check out, Merge, Rebase, Push, Pull, Rename, Delete, Solo, Hide …), a
  // remote branch, a pull request, a worktree, a stash and a tag; a row that cannot apply stays,
  // off, saying why. The rows are the atlas' refs as the list has them.
  import { defineMeta } from '@storybook/svelte-vite';
  import RefMenu from '$lib/components/git/RefMenu.svelte';
  import { refGroups, type RefRow } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';
  import OpenMenu from './OpenMenu.svelte';

  /** The `index`th row of the kind the refs have. */
  const row =
    (kind: RefRow['kind'], index = 0) =>
    async () => {
      const repo = await atlas('tab');
      const prs = { list: repo.prs, loading: repo.prsLoading, connected: true };
      const rows = repo.refs ? refGroups(repo.refs, prs, '').flatMap((g) => g.rows) : [];
      return { repo, row: rows.filter((r) => r.kind === kind)[index] ?? rows[0] };
    };

  const { Story } = defineMeta({
    title: 'App/Git/RefMenu',
    component: RefMenu,
    render: template,
    parameters: { mocks: 'ref', setup: row('local', 1) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const ref = loaded.row as RefRow}
  <div class="h-[640px]">
    <OpenMenu label={ref.label || ref.kind}>
      <RefMenu projectId={ATLAS} repo={loaded.repo as RepoState} row={ref} />
    </OpenMenu>
  </div>
{/snippet}

<Story name="A local branch" />
<Story name="HEAD's branch" parameters={{ setup: row('local', 0) }} />
<Story name="A remote branch" parameters={{ setup: row('remote', 0) }} />
<Story name="A pull request" parameters={{ setup: row('pr', 0) }} />
<Story name="A worktree" parameters={{ setup: row('worktree', 0) }} />
<Story name="A stash" parameters={{ setup: row('stash', 0) }} />
<Story name="A tag" parameters={{ setup: row('tag', 0) }} />
<Story name="In the middle of a merge" parameters={{ mocks: 'ref,git-conflict' }} />
