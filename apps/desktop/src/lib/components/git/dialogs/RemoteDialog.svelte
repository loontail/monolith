<script lang="ts">
  // "Add a remote" (docs/design/redesign/git.md 2.9), and the address of one that is there.
  import { Button, Dialog, Field, Input } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { addressProblem, validName } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { untrack } from 'svelte';
  import AddressField from './AddressField.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    /** The remote whose address it is; null: a new one. */
    remote?: { name: string; address: string } | null;
    onclose: () => void;
  }

  let { open, repo, remote = null, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let names = $derived((repo.detail?.remotes ?? []).map((r) => r.name));
  let name = $state(untrack(() => remote?.name ?? (names.includes('origin') ? '' : 'origin')));
  let address = $state(untrack(() => remote?.address ?? ''));

  let error = $derived.by(() => {
    const text = name.trim();
    if (remote || text === '') return null;
    if (!validName(text)) return t('git.dialog.badName');
    return names.includes(text) ? t('git.dialog.takenRemote') : null;
  });
  let valid = $derived(
    name.trim() !== '' &&
      error === null &&
      address.trim() !== '' &&
      addressProblem(address) === null &&
      address.trim() !== remote?.address,
  );

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!valid) return;
    onclose();
    void repo.act(
      remote
        ? { op: 'remoteAddress', name: remote.name, address: address.trim() }
        : { op: 'remoteAdd', name: name.trim(), address: address.trim() },
    );
  }
</script>

<Dialog
  {open}
  title={remote ? t('git.dialog.editAddress', { name: visibleText(remote.name) }) : t('git.dialog.addRemote')}
  size="sm"
  {onclose}
>
  <form id={form} class="grid gap-4" onsubmit={submit}>
    {#if !remote}
      <Field label={t('git.dialog.name')} {error}>
        {#snippet children({ id, describedby, invalid })}
          <Input bind:value={name} {id} {invalid} maxlength={255} aria-describedby={describedby} />
        {/snippet}
      </Field>
    {/if}
    <AddressField value={address} onchange={(text) => (address = text)} />
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" disabled={!valid}>
      {t(remote ? 'git.dialog.save' : 'git.dialog.add')}
    </Button>
  {/snippet}
</Dialog>
