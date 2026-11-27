<script lang="ts">
  // "Disconnect {host}?" (docs/design/redesign/git-profiles.md 2.1): what goes, as the core worked it
  // out for the sign-in. A sign-in the profile keeps on its own is signed out; the user's own, one
  // another profile shares, and a key are forgotten.
  import { ConfirmDialog } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import { refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';

  const t = i18n.t;

  let asked = $derived(gitProfiles.dialog?.kind === 'disconnect' ? gitProfiles.dialog : null);
  let busy = $state(false);
  let refused = $state<string | null>(null);

  let text = $derived.by(() => {
    if (!asked) return undefined;
    const { host, plan, failed } = asked;
    if (failed) return refusalText(t, failed, { address: host.address });
    switch (plan) {
      case 'signOut':
        return t('gitProfiles.disconnect.own', {
          user: host.username ?? host.address,
          address: host.address,
        });
      case 'forget':
        return t('gitProfiles.disconnect.machine');
      case 'keyStays':
        return t('gitProfiles.disconnect.ssh');
      default:
        return undefined;
    }
  });

  $effect(() => {
    if (asked) refused = null;
  });

  async function disconnect(): Promise<void> {
    if (!asked || busy) return;
    busy = true;
    const error = await gitProfiles.disconnect(asked.host);
    busy = false;
    refused = error ? refusalText(t, error, { address: asked.host.address }) : null;
  }

  function cancel(): void {
    if (!busy && gitProfiles.dialog?.kind === 'disconnect') gitProfiles.dialog = null;
  }
</script>

<ConfirmDialog
  open={asked !== null}
  title={t('gitProfiles.disconnectTitle', { host: asked?.host.name ?? '' })}
  {text}
  confirm={{
    label: t('gitProfiles.host.disconnect'),
    danger: true,
    // The question is asked once the core said what goes.
    busy: busy || (asked !== null && asked.plan === null && asked.failed === null),
  }}
  onconfirm={() => void disconnect()}
  oncancel={cancel}
>
  {#if refused}<p class="text-label text-error" role="alert">{refused}</p>{/if}
</ConfirmDialog>
