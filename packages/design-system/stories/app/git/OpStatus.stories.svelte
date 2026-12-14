<script module lang="ts">
  // What runs or ran in a checkout (OpStatus): the Git tab's card in the corner of the graph
  // (`look: 'card'`) and the Changes panel's notice in its column (`'notice'`). An operation that
  // runs, with its phase and a way to stop it; one that went well; and one that failed, each failure
  // the dev mocks have, with what to do about it (and the output of a hook that failed).
  import { defineMeta } from '@storybook/svelte-vite';
  import OpStatus from '$lib/components/git/OpStatus.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, until } from './atlas';
  import Sheet from './Sheet.svelte';

  /** The atlas read, `start` run on it, and the moment it takes to say so. */
  const started =
    (start: (repo: RepoState) => void = (repo) => repo.fetch()) =>
    async () => {
      const repo = await atlas('tab', false);
      start(repo);
      await until(() => repo.card !== null && repo.strip !== null, 4000);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/OpStatus',
    component: OpStatus,
    render: template,
    args: { look: 'card' },
    argTypes: {
      look: { control: 'inline-radio', options: ['card', 'notice'] },
    },
    parameters: { frame: 'bare', mocks: 'ref,git-running', setup: started() },
  });
</script>

{#snippet template(args: { look?: 'card' | 'notice' }, { loaded }: { loaded: Record<string, unknown> })}
  {#if args.look === 'notice'}
    <Sheet width={392} padded>
      <OpStatus projectId={ATLAS} repo={loaded.repo as RepoState} look="notice" />
    </Sheet>
  {:else}
    <Sheet>
      <div class="relative flex-1">
        <OpStatus projectId={ATLAS} repo={loaded.repo as RepoState} look="card" />
      </div>
    </Sheet>
  {/if}
{/snippet}

<Story name="Fetch runs" />
<Story name="Fetch runs, the panel's" args={{ look: 'notice' }} />
<Story name="Push runs" parameters={{ setup: started((repo) => repo.push()) }} />
<Story
  name="Went well"
  parameters={{ mocks: 'ref,git-slow,git-behind', setup: started((repo) => repo.pull()) }}
/>
<Story name="Failed: sign-in needed" parameters={{ mocks: 'ref,git-error:authNeeded' }} />
<Story name="Failed: host key changed" parameters={{ mocks: 'ref,git-error:hostKeyChanged' }} />
<Story name="Failed: repository not found" parameters={{ mocks: 'ref,git-error:repoNotFound' }} />
<Story name="Failed: behind" parameters={{ mocks: 'ref,git-error:behind' }} />
<Story name="Failed: index locked" parameters={{ mocks: 'ref,git-error:indexLocked' }} />
<Story name="Failed: no identity" parameters={{ mocks: 'ref,git-error:noIdentity' }} />
<Story name="Failed: a hook" parameters={{ mocks: 'ref,git-error:hookFailed' }} />
<Story name="Failed: LFS missing" parameters={{ mocks: 'ref,git-error:lfsMissing' }} />
<Story name="Failed: disk full" parameters={{ mocks: 'ref,git-error:diskFull' }} />
<Story name="Failed: anything else" parameters={{ mocks: 'ref,git-error:failed' }} />
<Story
  name="Failed, the panel's"
  args={{ look: 'notice' }}
  parameters={{ mocks: 'ref,git-error:hookFailed' }}
/>
