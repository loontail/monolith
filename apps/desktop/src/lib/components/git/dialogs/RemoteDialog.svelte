<script lang="ts">
  // The address of a remote that is there. A new one is Add a remote's (add-remote/).
  import { Button, Dialog } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { addressProblem } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { untrack } from 'svelte';
  import AddressField from './AddressField.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    /** The remote whose address it is. */
    remote: { name: string; address: string };
    onclose: () => void;
  }

  let { open, repo, remote, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let address = $state(untrack(() => remote.address));

  let valid = $derived(
    address.trim() !== '' && addressProblem(address) === null && address.trim() !== remote.address,
  );

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!valid) return;
    onclose();
    void repo.act({ op: 'remoteAddress', name: remote.name, address: address.trim() });
  }
</script>

<Dialog {open} title={t('git.dialog.editAddress', { name: visibleText(remote.name) })} size="sm" {onclose}>
  <form id={form} class="grid gap-4" onsubmit={submit}>
    <AddressField value={address} onchange={(text) => (address = text)} />
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" disabled={!valid}>{t('git.dialog.save')}</Button>
  {/snippet}
</Dialog>
