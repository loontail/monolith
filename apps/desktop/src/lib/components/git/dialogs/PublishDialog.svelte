<script lang="ts">
  // Publishing a repository that has no remote (docs/design/redesign/git.md 2.9, 6.13): a new repository on
  // a connected host of the repository's Git profile, or an address. What the host would not take is said
  // where it was chosen.
  import { untrack } from 'svelte';
  import { Button, Dialog, Field, Input, LoadingState, Select, Switch } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitApi, type PublishOptions, type PublishTo } from '$lib/git/api';
  import { errorOf } from '$lib/git/errors';
  import { addressProblem, validRepoName } from '$lib/git/names';
  import type { Tried } from '$lib/git/ops.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { connectHost } from '$lib/git/signin';
  import { i18n } from '$lib/i18n/index.svelte';
  import AddressField from './AddressField.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    /** The last answer, which the host would not take. */
    tried?: Tried | null;
    onpublish: (to: PublishTo) => void;
    onclose: () => void;
  }

  let { open, repo, tried = null, onpublish, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();
  /** The choice of "Another address". */
  const ADDRESS = '';

  let options = $state.raw<PublishOptions | null>(null);
  let failed = $state<string | null>(null);
  $effect(() => {
    const id = repo.id;
    let ended = false;
    void (async () => {
      try {
        const r = await gitApi.gitPublishOptions(id);
        if (ended) return;
        if (r.status === 'ok') options = r.data;
        else failed = r.error.message;
      } catch (e) {
        if (!ended) failed = errorOf(e).message;
      }
    })();
    return () => {
      ended = true;
    };
  });

  const before = untrack(() => tried?.to ?? null);
  let on = $state<string | null>(before?.kind === 'host' ? before.hostId : before ? ADDRESS : null);
  let name = $state(before?.kind === 'host' ? before.name : '');
  let owner = $state<string | null>(before?.kind === 'host' ? before.owner : null);
  let secret = $state(before?.kind === 'host' ? before.private : true);
  let address = $state(before?.kind === 'address' ? before.address : '');
  let problem = $derived(tried?.problem ?? null);

  let hosts = $derived(options?.hosts ?? []);
  // The first host, once they are known, unless the user chose.
  let chosen = $derived(on ?? hosts[0]?.hostId ?? ADDRESS);
  let host = $derived(hosts.find((h) => h.hostId === chosen) ?? null);
  let named = $derived(name !== '' ? name : (options?.name ?? ''));
  let owned = $derived(
    host ? (owner !== null && host.owners.includes(owner) ? owner : (host.owners[0] ?? '')) : '',
  );

  let nameError = $derived.by(() => {
    if (!host) return null;
    if (named !== '' && !validRepoName(named)) return t('git.dialog.badName');
    // The name is taken there: on that host, of that owner.
    const taken = problem === 'repoExists' && tried?.to.kind === 'host' ? tried.to : null;
    return taken?.hostId === host.hostId && taken.owner === owned && taken.name === named
      ? t('git.dialog.nameTaken')
      : null;
  });
  let onError = $derived(
    problem === 'cannotCreate' && tried?.to.kind === 'host' && tried.to.hostId === chosen
      ? t('git.dialog.cannotCreate')
      : null,
  );
  let valid = $derived(
    host
      ? validRepoName(named) && nameError === null && owned !== ''
      : address.trim() !== '' && addressProblem(address) === null,
  );

  let choices = $derived([
    ...hosts.map((h) => ({
      value: h.hostId,
      label: t('git.dialog.publishHost', { host: visibleText(h.name), login: visibleText(h.login) }),
    })),
    { value: ADDRESS, label: t('git.dialog.publishAddress') },
  ]);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!valid) return;
    if (host) onpublish({ kind: 'host', hostId: host.hostId, owner: owned, name: named, private: secret });
    else onpublish({ kind: 'address', address: address.trim() });
  }

  function connect() {
    onclose();
    connectHost(repo);
  }
</script>

<Dialog {open} title={t('git.dialog.publish', { repo: visibleText(repo.view.name) })} {onclose}>
  {#if options === null && failed === null}
    <LoadingState scale="row" />
  {:else}
    <form id={form} class="grid gap-4" onsubmit={submit}>
      {#if failed !== null}
        <p class="text-label text-error" role="alert">
          {t('git.dialog.hostsFailed', { reason: visibleText(failed) })}
        </p>
      {/if}
      {#if hosts.length > 0}
        <div class="grid gap-1.5">
          <div class="flex min-w-0 items-center justify-between gap-3">
            <span class="shrink-0">{t('git.dialog.publishOn')}</span>
            <Select
              value={chosen}
              label={t('git.dialog.publishOn')}
              items={choices}
              onchange={(v) => (on = v)}
            />
          </div>
          {#if onError}<p class="text-label text-error" role="alert">{onError}</p>{/if}
        </div>
      {/if}
      {#if host}
        <Field label={t('git.dialog.name')} error={nameError}>
          {#snippet children({ id, describedby, invalid })}
            <Input
              bind:value={() => named, (text) => (name = text)}
              {id}
              {invalid}
              maxlength={100}
              aria-describedby={describedby}
              data-git-publish-name
            />
          {/snippet}
        </Field>
        {#if host.owners.length > 1}
          <div class="flex min-w-0 items-center justify-between gap-3">
            <span class="shrink-0">{t('git.dialog.owner')}</span>
            <Select
              value={owned}
              label={t('git.dialog.owner')}
              items={host.owners.map((o) => ({ value: o, label: visibleText(o) }))}
              onchange={(v) => (owner = v)}
            />
          </div>
        {/if}
        <div class="flex min-w-0 items-center justify-between gap-3">
          <span class="shrink-0">{t('git.dialog.private')}</span>
          <Switch bind:checked={secret} label={t('git.dialog.private')} />
        </div>
      {:else}
        <AddressField value={address} onchange={(text) => (address = text)} />
        {#if hosts.length === 0 && failed === null}
          <div>
            <Button variant="link" size="sm" onclick={connect}>{t('git.dialog.connectHost')}</Button>
          </div>
        {/if}
      {/if}
    </form>
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" disabled={!valid}>{t('git.dialog.publishDo')}</Button>
  {/snippet}
</Dialog>
