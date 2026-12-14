<script module lang="ts">
  // The dialogs of Git, mounted once over the window (GitDialogs): what SSH asks stands over
  // everything, then the core's question, then the dialog a click asked for. Each dialog a click of
  // the Git views asks for, as `gitDialogs.open` has it: renaming and removing a remote, renaming a
  // branch, its upstream, deleting a tag, a stash renamed, dropped, made a branch, Stash, a tag,
  // Squash, Edit address, Add a remote.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitDialogs from '$lib/components/git/dialogs/GitDialogs.svelte';
  import { gitDialogs } from '$lib/git';
  import type { GitDialog } from '$lib/git/dialogs.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, commits } from './atlas';

  type Asked = GitDialog | null;
  const asking = (ask: (repo: RepoState) => Asked) => async () => {
    const repo = await atlas('tab');
    const dialog = ask(repo);
    if (dialog) gitDialogs.open(dialog);
    return {};
  };
  const stash = (repo: RepoState) => repo.refs?.stashes[0];

  const { Story } = defineMeta({
    title: 'App/Git/GitDialogs',
    component: GitDialogs,
    parameters: {
      mocks: 'ref',
      setup: asking((repo) => ({ kind: 'renameBranch', repo, name: 'task/git-hunks' })),
    },
  });
</script>

<Story name="Rename a branch" />
<Story
  name="Its upstream"
  parameters={{ setup: asking((repo) => ({ kind: 'upstream', repo, name: 'main', current: 'origin/main' })) }}
/>
<Story
  name="Rename a remote"
  parameters={{ setup: asking((repo) => ({ kind: 'renameRemote', repo, remote: 'origin' })) }}
/>
<Story
  name="Remove a remote"
  parameters={{ setup: asking((repo) => ({ kind: 'removeRemote', repo, remote: 'origin' })) }}
/>
<Story
  name="Edit an address"
  parameters={{
    setup: asking((repo) => ({
      kind: 'editAddress',
      repo,
      remote: 'origin',
      address: repo.detail?.remotes[0]?.address ?? '',
    })),
  }}
/>
<Story
  name="Delete a tag"
  parameters={{ setup: asking((repo) => ({ kind: 'deleteTag', repo, name: 'v0.4.0' })) }}
/>
<Story name="Stash" parameters={{ setup: asking((repo) => ({ kind: 'stash', repo })) }} />
<Story
  name="Rename a stash"
  parameters={{
    setup: asking((repo) => {
      const s = stash(repo);
      return s ? { kind: 'renameStash', repo, stash: s } : null;
    }),
  }}
/>
<Story
  name="Drop a stash"
  parameters={{
    setup: asking((repo) => {
      const s = stash(repo);
      return s ? { kind: 'dropStash', repo, stash: s } : null;
    }),
  }}
/>
<Story
  name="A branch of a stash"
  parameters={{
    setup: asking((repo) => {
      const s = stash(repo);
      return s ? { kind: 'stashBranch', repo, stash: s } : null;
    }),
  }}
/>
<Story
  name="A tag"
  parameters={{ setup: asking((repo) => ({ kind: 'tag', repo, commit: commits(repo)[0] ?? '' })) }}
/>
<Story
  name="Squash"
  parameters={{ setup: asking((repo) => ({ kind: 'squash', repo, commits: commits(repo).slice(0, 2) })) }}
/>
<Story name="Add a remote" parameters={{ setup: asking((repo) => ({ kind: 'addRemote', repo })) }} />
