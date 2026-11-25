<script lang="ts">
  // "Disconnect {host}?" (docs/design/redesign/git-profiles.md 2.1): what goes, said for the kind
  // of sign-in. A sign-in of the profile's own is signed out; the machine's and a key are forgotten.
  import { ConfirmDialog } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import { i18n } from '$lib/i18n/index.svelte';

  const t = i18n.t;

  let asked = $derived(gitProfiles.dialog?.kind === 'disconnect' ? gitProfiles.dialog : null);
  let busy = $state(false);
  let refused = $state<string | null>(null);

  let text = $derived.by(() => {
    const host = asked?.host;
    if (!host) return undefined;
    if (host.method === 'sshKey') return t('gitProfiles.disconnect.ssh');
    if (host.machineSignIn) return t('gitProfiles.disconnect.machine');
    return t('gitProfiles.disconnect.own', { user: host.username ?? host.address, address: host.address });
  });

  $effect(() => {
    if (asked) refused = null;
  });

  async function disconnect(): Promise<void> {
    if (!asked || busy) return;
    busy = true;
    const error = await gitProfiles.disconnect(asked.host);
    busy = false;
    refused = error?.message ?? null;
  }

  function cancel(): void {
    if (!busy && gitProfiles.dialog?.kind === 'disconnect') gitProfiles.dialog = null;
  }
</script>

<ConfirmDialog
  open={asked !== null}
  title={t('gitProfiles.disconnectTitle', { host: asked?.host.name ?? '' })}
  {text}
  confirm={{ label: t('gitProfiles.host.disconnect'), danger: true, busy }}
  onconfirm={() => void disconnect()}
  oncancel={cancel}
>
  {#if refused}<p class="text-label text-error" role="alert">{refused}</p>{/if}
</ConfirmDialog>
