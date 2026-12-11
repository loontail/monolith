<script lang="ts">
  // A repository's Git profile in Settings › Projects: the
  // select button with the profile's ring, and the compact menu, then Git's own settings. A pick is
  // the one of the commit button (IdentityPicker): the core writes it into the repository's own
  // settings; it shows at once and goes back when it could not be written. The dot on the ring and
  // the state line of the current row are the commit button's.
  import { Button, CutText, Menu } from '@monolith/design-system';
  import { gitProfiles } from '$lib/git-profiles';
  import { chipFace, drifted, menuRows } from '$lib/git-profiles/model';
  import type { RepoLike } from '$lib/git-profiles/store.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import GitProfileMark from './GitProfileMark.svelte';
  import ProfileMenu from './ProfileMenu.svelte';

  interface Props {
    repo: RepoLike;
    /** The repository's name, for the button's name. */
    name: string;
    /** Git cannot read the repository. */
    disabled?: boolean;
  }

  let { repo, name, disabled = false }: Props = $props();
  const t = i18n.t;

  let open = $state(false);
  let identity = $derived(gitProfiles.identityOf(repo));
  let face = $derived(chipFace(identity, gitProfiles.profiles, gitProfiles.listed));
  let writing = $derived(gitProfiles.writing.has(repo.id));
  let menu = $derived(
    menuRows(
      identity,
      gitProfiles.profiles,
      {
        changed: t('gitProfiles.picker.changed'),
        notWritten: t('gitProfiles.picker.notWritten'),
        signIn: (host) => t('gitProfiles.picker.signIn', { host }),
      },
      gitProfiles.listed,
    ),
  );
  // The repository's own identity is the last row here, as Git's own settings.
  let rows = $derived(menu.rows.filter((row) => row.value !== 'own'));
  let label = $derived(
    face.kind === 'profile'
      ? face.profile.label
      : face.kind === 'own'
        ? face.label
        : face.kind === 'none'
          ? t('gitProfiles.picker.choose')
          : '',
  );
  /**
   * Who commits there, or the profile it names, is on its way. Where the list of profiles failed the
   * select opens on the failure and its Try again.
   */
  let waiting = $derived(face.kind === 'unknown' && !(identity !== null && gitProfiles.listFailed));
  /** Git cannot read the repository, or it waits. */
  let off = $derived(disabled || waiting);

  function pick(value: string): void {
    open = false;
    void gitProfiles.setIdentity(repo, value === 'own' ? { kind: 'own' } : { kind: 'profile', id: value });
  }
</script>

<Menu.Root kind="pick" bind:open>
  <Menu.Trigger disabled={off}>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="select"
        size="sm"
        chevron
        class="max-w-pick shrink-0"
        disabled={off}
        aria-label={label
          ? t('settings.projects.git.pick', { repo: name, label })
          : t('settings.projects.git.menu', { repo: name })}
        aria-busy={waiting && !disabled ? 'true' : undefined}
        data-profile-select={face.kind}
        data-measure="profile-select"
      >
        <!-- The select button: the ring 8 from the label, in the weight of the text. -->
        <span class="flex min-w-0 items-center gap-2">
          <GitProfileMark
            letters={face.kind === 'profile'
              ? face.profile.initials
              : face.kind === 'own'
                ? face.letters
                : ''}
            color={face.kind === 'profile' ? face.profile.color : null}
            email={face.kind === 'profile' ? face.profile.authorEmail : null}
            photo={face.kind === 'profile' ? face.profile.photo : null}
            size={18}
            dot={drifted(identity)}
            dim={writing}
          />
          {#if label}
            <CutText text={label} class={face.kind === 'none' ? 'text-attention' : undefined} />
          {/if}
        </span>
      </Button>
    {/snippet}
  </Menu.Trigger>
  <!-- Compact, wider where the current row says it is not as written. -->
  <Menu.Content
    width={rows.some((row) => row.tone !== 'faint') ? 280 : POP_WIDTH.sm}
    align="end"
    label={t('settings.projects.git.menu', { repo: name })}
  >
    {#if gitProfiles.listFailed}
      <Menu.Failed text={t('gitProfiles.notRead')} onretry={() => void gitProfiles.reload()} />
    {:else}
      <ProfileMenu
        form="compact"
        {rows}
        current={menu.current}
        onpick={pick}
        own={t('settings.projects.git.own')}
      />
    {/if}
  </Menu.Content>
</Menu.Root>
