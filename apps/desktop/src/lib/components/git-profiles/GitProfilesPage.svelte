<script lang="ts">
  // Settings › Git profiles: the profiles in the order
  // they were made, and the chosen one. Opened at a profile or with New profile or Connect a host
  // when Settings is opened so.
  import { untrack } from 'svelte';
  import { Button, Spinner } from '@monolith/design-system';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { codeWords, LIMITS } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import MasterDetail from '../settings/MasterDetail.svelte';
  import DisconnectDialog from './DisconnectDialog.svelte';
  import GitProfileMark from './GitProfileMark.svelte';
  import ProfileDetail from './ProfileDetail.svelte';
  import RemoveProfileDialog from './RemoveProfileDialog.svelte';

  const t = i18n.t;

  // The page says what is, also what changed outside the app. The import of the user's own identity
  // says when it is done.
  void (gitProfiles.loaded ? gitProfiles.reload() : gitProfiles.ensure());

  let shown = $derived(
    (gitProfiles.profiles.find((p) => p.id === gitProfiles.selected) ?? gitProfiles.profiles[0])?.id ?? null,
  );
  let failed = $derived.by(() => {
    const error = gitProfiles.failed;
    if (!error) return null;
    const words = codeWords(error.code);
    return words ? t(words) : error.message;
  });

  // Opened at a profile, or to make one or to connect a host.
  $effect(() => {
    const focus = ui.settings.focus;
    if (!focus?.gitProfile && focus?.dialog !== 'newGitProfile' && focus?.dialog !== 'connectHost') return;
    ui.focusTaken();
    untrack(() => {
      if (focus.gitProfile) gitProfiles.selected = focus.gitProfile;
      if (focus.dialog === 'newGitProfile' && gitProfiles.dialog?.kind !== 'new') gitProfiles.openNew();
      if (focus.dialog === 'connectHost') void gitProfiles.ensure().then(() => connectAt(focus.gitProfile));
    });
  });

  function connectAt(id: string | undefined): void {
    const profile = gitProfiles.view(id) ?? gitProfiles.profiles[0];
    if (profile) gitProfiles.connect(profile.id);
  }
</script>

<MasterDetail
  label={t('gitProfiles.title')}
  items={gitProfiles.profiles}
  selected={shown}
  onselect={(id) => (gitProfiles.selected = id)}
  onrename={(id) => {
    gitProfiles.selected = id;
    gitProfiles.renaming = id;
  }}
  add={{
    label: t('gitProfiles.new'),
    run: () => gitProfiles.openNew(),
    hidden: gitProfiles.profiles.length >= LIMITS.profiles || failed !== null,
  }}
  item={(profile) => ({ label: profile.label })}
  loading={!gitProfiles.loaded}
  {failed}
  onretry={() => void gitProfiles.reload()}
>
  {#snippet mark(profile: GitProfileView, size: 24 | 28)}
    <GitProfileMark
      letters={profile.initials}
      color={profile.color}
      email={profile.authorEmail}
      photo={profile.photo}
      {size}
    />
  {/snippet}

  {#snippet detail(profile: GitProfileView)}
    <ProfileDetail {profile} />
  {/snippet}

  {#snippet empty()}
    {#if gitProfiles.importing}
      <div
        class="flex flex-1 items-center justify-center gap-2 py-12 text-muted"
        role="status"
        data-git-importing
      >
        <Spinner />{t('gitProfiles.importing')}
      </div>
    {:else}
      <div class="grid flex-1 place-items-center content-center gap-3 py-12" data-git-profiles-empty>
        <p class="text-title">{t('gitProfiles.none')}</p>
        <Button variant="primary" onclick={() => gitProfiles.openNew()}>{t('gitProfiles.new')}</Button>
      </div>
    {/if}
  {/snippet}
</MasterDetail>

<!-- New profile is the window's (shell/dialogs.ts): Clone asks for it too. -->
<RemoveProfileDialog />
<DisconnectDialog />
