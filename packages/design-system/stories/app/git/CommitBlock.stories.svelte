<script module lang="ts">
  // The commit at the foot of the changes (CommitBlock): the message, the Git profile it commits as
  // (IdentityPicker), and the commit button with its chevron (Commit and push, Amend, Skip hooks).
  // Nothing staged, a message typed, amending, finishing a merge, no commit yet, and every identity
  // the repository may have: a profile's, Git's own, none, one something else changed.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitBlock from '$lib/components/git/CommitBlock.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('panel', false);
      then(repo);
      return { repo };
    };
  const typed = (repo: RepoState) => void (repo.draft = 'Clamp terminal resize to the runtime limits');

  const { Story } = defineMeta({
    title: 'App/Git/CommitBlock',
    component: CommitBlock,
    render: template,
    argTypes: { most: { control: 'number' } },
    parameters: { frame: 'bare', mocks: 'ref', setup: read() },
  });
</script>

{#snippet template(args: { most?: number }, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet width={392}>
    <div class="flex-1"></div>
    <CommitBlock projectId={ATLAS} repo={loaded.repo as RepoState} most={args.most} />
  </Sheet>
{/snippet}

<Story name="Something staged" />
<Story name="A message typed" parameters={{ setup: read(typed) }} />
<Story
  name="A long message"
  parameters={{
    setup: read(
      (repo) =>
        void (repo.draft = [
          'Clamp terminal resize to the runtime limits',
          '',
          'The PTY refused sizes past its limits and the terminal kept the old one. Clamp the',
          'size before it is sent, and say so in the status line when it was clamped.',
          '',
          'Refs: #412',
        ].join('\n')),
    ),
  }}
/>
<Story name="Nothing staged" parameters={{ mocks: 'ref,git-clean' }} />
<Story
  name="Amend"
  parameters={{ mocks: 'ref,git-clean', setup: read((repo) => void (repo.amend = true)) }}
/>
<Story name="Finishing a merge" parameters={{ mocks: 'ref,git-conflict' }} />
<Story name="The first commit" parameters={{ mocks: 'ref,git-unborn', setup: read(typed) }} />
<Story name="As Git says" parameters={{ mocks: 'ref,git-identity-own', setup: read(typed) }} />
<Story name="No name or e-mail" parameters={{ mocks: 'ref,git-identity-none', setup: read(typed) }} />
<Story name="The profile was changed" parameters={{ mocks: 'ref,git-identity-drift', setup: read(typed) }} />
<Story name="No Git profile" parameters={{ mocks: 'ref,git-profiles-empty', setup: read(typed) }} />
