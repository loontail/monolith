<script lang="ts">
  // The card "Hosts" of a Git profile (docs/design/redesign/git-profiles.md 2.1): one row per host,
  // one open at a time, and the row that connects another.
  import { AddRow, CardList } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { i18n } from '$lib/i18n/index.svelte';
  import HostRow from './HostRow.svelte';

  let { profile }: { profile: GitProfileView } = $props();
  const t = i18n.t;

  let opened = $state<string | null>(null);

  // A host that was just connected has the focus, once the dialog has given back its own.
  $effect(() => {
    const done = gitProfiles.flow.done;
    if (!done || done.profileId !== profile.id) return;
    gitProfiles.flow.done = null;
    focusWhenClosed(done.id);
  });

  function focusWhenClosed(id: string, frames = 90): void {
    requestAnimationFrame(() => {
      if (document.querySelector('[data-connect-host]') && frames > 0) return focusWhenClosed(id, frames - 1);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-host-row="${id}"]`)?.focus());
    });
  }
</script>

<CardList label={t('gitProfiles.hosts')} labelTone="plain" density="settings" data-settings-group="git-hosts">
  {#each profile.hosts as host (host.id)}
    <HostRow
      {profile}
      {host}
      open={opened === host.id}
      disabled={gitProfiles.gitMissing}
      ontoggle={() => (opened = opened === host.id ? null : host.id)}
    />
  {/each}
  <AddRow
    label={t('gitProfiles.connectHost')}
    disabled={gitProfiles.gitMissing}
    data-setting-row="git-connect-host"
    onclick={() => gitProfiles.connect(profile.id)}
  />
</CardList>
