<script module lang="ts">
  // The + of the refs (RefsCreate): in the Filters popover's find line, one button that makes what
  // the chosen group holds (a branch, a remote, a worktree, a tag, a pull request), or nothing where
  // nothing can be made now; without a group its menu of all of them, each off where it cannot be
  // made (no commit yet). The menu is opened as the keys open it.
  import { defineMeta } from '@storybook/svelte-vite';
  import RefsCreate from '$lib/components/git/RefsCreate.svelte';
  import type { GroupId } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, opens } from './atlas';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const GROUPS: readonly GroupId[] = ['local', 'remote', 'prs', 'worktrees', 'stashes', 'tags'];

  const { Story } = defineMeta({
    title: 'App/Git/RefsCreate',
    component: RefsCreate,
    render: template,
    parameters: { mocks: 'ref', setup: async () => ({ repo: await atlas('tab', false) }) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <RefsCreate projectId={ATLAS} repo={loaded.repo as RepoState} />
{/snippet}

{#snippet groups(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Rows>
    {#each GROUPS as group (group)}
      <Row name={group}><RefsCreate projectId={ATLAS} repo={loaded.repo as RepoState} {group} /></Row>
    {/each}
  </Rows>
{/snippet}

<Story name="Its menu" play={opens('[data-git-refs-create]')} />
<Story
  name="Its menu, no commit yet"
  parameters={{ mocks: 'ref,git-unborn' }}
  play={opens('[data-git-refs-create]')}
/>
<Story name="Each group's" template={groups} />
<Story name="Each group's, no commit yet" template={groups} parameters={{ mocks: 'ref,git-unborn' }} />
