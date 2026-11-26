<script lang="ts">
  // Publishing a repository that has no remote (docs/design/redesign/git.md 2.9): the address it goes to.
  import { Button, Dialog } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import type { PublishTo } from '$lib/git/api';
  import { addressProblem } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AddressField from './AddressField.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    onpublish: (to: PublishTo) => void;
    onclose: () => void;
  }

  let { open, repo, onpublish, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let address = $state('');
  let valid = $derived(address.trim() !== '' && addressProblem(address) === null);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (valid) onpublish({ kind: 'address', address: address.trim() });
  }
</script>

<Dialog {open} title={t('git.dialog.publish', { repo: visibleText(repo.view.name) })} {onclose}>
  <form id={form} onsubmit={submit}>
    <AddressField value={address} onchange={(text) => (address = text)} />
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" disabled={!valid}>{t('git.dialog.publishDo')}</Button>
  {/snippet}
</Dialog>
