<script lang="ts">
  // Who a commit is made as (docs/design/redesign/git-profiles.md 2.3, 2.4): a chip in the foot of
  // the commit card with the profile of the repository in view, and a menu over it to pick another.
  // A pick is written into the repository's own settings by the core; it shows at once and goes
  // back when it could not be written.
  import { Button, Menu } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import { chipFace, drifted, menuRows } from '$lib/git-profiles/model';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import GitProfileMark from './GitProfileMark.svelte';
  import ProfileMenu from './ProfileMenu.svelte';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  void gitProfiles.ensure();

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
   * chip opens on the failure and its Try again.
   */
  let waiting = $derived(face.kind === 'unknown' && !(identity !== null && gitProfiles.listFailed));
  /** A write runs in the repository, or it waits. */
  let off = $derived(repo.running.length > 0 || waiting);

  // A failure's "Choose" opens it.
  $effect(() => {
    if (gitProfiles.pickerFor !== repo.id) return;
    gitProfiles.pickerFor = null;
    open = true;
  });

  function pick(value: string): void {
    open = false;
    void gitProfiles.setIdentity(repo, value === 'own' ? { kind: 'own' } : { kind: 'profile', id: value });
  }

  function add(): void {
    open = false;
    if (face.kind === 'own' && identity) gitProfiles.openNew({ name: identity.name, email: identity.email });
    else gitProfiles.openNew();
    gitProfiles.openSettings(null, 'newGitProfile');
  }
</script>

<Menu.Root kind="pick" bind:open>
  <Menu.Trigger disabled={off}>
    {#snippet child({ props })}
      <!-- At rest under its open menu, as drawn; "Choose a Git profile" is never cut. -->
      <Button
        {...props}
        variant="ghost"
        size="sm"
        chevron
        steady
        class={face.kind === 'none' ? 'max-w-[200px]' : 'max-w-[170px]'}
        disabled={off}
        aria-label={face.kind === 'none' || face.kind === 'unknown'
          ? label || t('gitProfiles.picker.head')
          : t('gitProfiles.picker.label', { label })}
        aria-busy={waiting ? 'true' : undefined}
        data-identity-picker={face.kind}
        data-measure="identity-chip"
      >
        {#snippet leading()}
          <GitProfileMark
            letters={face.kind === 'profile'
              ? face.profile.initials
              : face.kind === 'own'
                ? face.letters
                : ''}
            color={face.kind === 'profile' ? face.profile.color : null}
            size={20}
            dot={drifted(identity)}
            dim={writing}
          />
        {/snippet}
        {#if label}<span class={['truncate', face.kind === 'none' && 'text-attention']}>{label}</span>{/if}
      </Button>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content
    width={322}
    side="top"
    align="start"
    offset={11}
    alignOffset={8}
    label={t('gitProfiles.picker.head')}
  >
    {#if gitProfiles.listFailed}
      <Menu.Failed text={t('gitProfiles.notRead')} onretry={() => void gitProfiles.reload()} />
    {:else}
      <ProfileMenu
        form="rich"
        rows={menu.rows}
        current={menu.current}
        onpick={pick}
        head={t('gitProfiles.picker.head')}
        add={{ label: t('gitProfiles.picker.add'), run: add }}
      />
    {/if}
  </Menu.Content>
</Menu.Root>
