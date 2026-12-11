<script lang="ts">
  // "New SSH key": a name, and the key is made in the
  // user's ~/.ssh by ssh-keygen, which asks for its passphrase itself. Never over a file. Made for a
  // profile, the key's comment is the profile's e-mail. Create waits for a name; Enter presses it.
  import { Button, Dialog, Field, Input } from '@monolith/design-system';
  import { gitProfiles } from '$lib/git-profiles';
  import { refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    /** The profile the key is made for. */
    profileId: string | null;
    onmade: (keyId: string) => void;
    onclose: () => void;
  }

  let { open, profileId, onmade, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let name = $state('id_ed25519_monolith');
  let busy = $state(false);
  let refused = $state<string | null>(null);
  let problem = $derived(
    name.trim() === '' || /^[A-Za-z0-9._-]{1,60}$/u.test(name.trim()) ? null : t('gitProfiles.error.keyName'),
  );

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || problem !== null || name.trim() === '') return;
    busy = true;
    const made = await gitProfiles.createSshKey(name.trim(), profileId);
    busy = false;
    if (made.status === 'ok') return onmade(made.data.id);
    refused = refusalText(t, made.error);
  }
</script>

<Dialog {open} title={t('gitProfiles.keys.new')} {busy} onclose={() => onclose()}>
  <form id={form} onsubmit={(event) => void submit(event)}>
    <Field label={t('gitProfiles.newKey.name')} error={problem ?? refused}>
      {#snippet children({ id, describedby, invalid })}
        <Input
          bind:value={name}
          {id}
          {invalid}
          mono
          maxlength={60}
          spellcheck={false}
          aria-describedby={describedby}
          oninput={() => (refused = null)}
        />
      {/snippet}
    </Field>
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => onclose()}>{t('ui.cancel')}</Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      hint="Enter"
      {busy}
      disabled={problem !== null || name.trim() === ''}
      why={problem === null && name.trim() === '' ? t('gitProfiles.newKey.typeName') : undefined}
    >
      {t('gitProfiles.create')}
    </Button>
  {/snippet}
</Dialog>
