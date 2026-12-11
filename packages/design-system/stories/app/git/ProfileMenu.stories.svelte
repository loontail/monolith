<script module lang="ts">
  // The rows of a profile menu (ProfileMenu): each profile with its ring, the current one checked;
  // rich (322 wide, the name and e-mail under each) or compact (230, the label alone, a second line
  // only where the current one is not as written); its head, Add a Git profile under a line, and
  // Git's own settings last. In an open menu, as the commit button and Settings › Projects have it.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProfileMenu from '$lib/components/git-profiles/ProfileMenu.svelte';
  import { gitProfiles } from '$lib/git-profiles';
  import { menuRows, type MenuRow } from '$lib/git-profiles/model';
  import OpenMenu from './OpenMenu.svelte';
  import { profiles } from './profiles';

  const WORDS = {
    changed: 'Changed outside Monolith',
    notWritten: 'Not written yet',
    signIn: (host: string) => `Sign in to ${host}`,
  };

  const { Story } = defineMeta({
    title: 'App/Git/ProfileMenu',
    component: ProfileMenu,
    render: template,
    args: { form: 'rich', head: 'Commit and push as' },
    argTypes: { form: { control: 'inline-radio', options: ['rich', 'compact'] }, head: { control: 'text' } },
    parameters: {
      mocks: 'ref',
      setup: async () => {
        const all = await profiles();
        return menuRows(null, all, WORDS, gitProfiles.listed);
      },
    },
  });
</script>

{#snippet template(
  args: { form: 'rich' | 'compact'; head?: string },
  { loaded }: { loaded: Record<string, unknown> },
)}
  <div class="h-[480px]">
    <OpenMenu label="Personal" width={args.form === 'rich' ? 322 : 230}>
      <ProfileMenu
        form={args.form}
        rows={loaded.rows as MenuRow[]}
        current={(loaded.rows as MenuRow[])[0]?.value ?? null}
        onpick={() => {}}
        head={args.head}
        add={{ label: 'Add a Git profile', run: () => {} }}
        own="Git's own settings"
      />
    </OpenMenu>
  </div>
{/snippet}

<Story name="Rich" />
<Story name="Compact" args={{ form: 'compact', head: undefined }} />
<Story name="Twenty profiles" parameters={{ mocks: 'ref,git-profiles-full' }} />
