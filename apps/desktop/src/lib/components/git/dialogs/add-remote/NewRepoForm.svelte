<script lang="ts">
  // New repository, in Add a remote: the integration it is made on (where the profile has more than
  // one that can), the owner, the name with the address it will have, the description and who may see
  // it, as the host asks them; labels over their fields. It starts empty. What the host refused stands
  // where it was chosen; a name it has offers the next one.
  import { Button, Field, HostAccount, Input, Segmented, Select } from '@monolith/design-system';
  import { Building2, CircleAlert, Globe, Info, Lock } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { RemoteHostView, RepoVisibility } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    host: RemoteHostView;
    /** The integrations that can make one; the choice among them where there are several. */
    hosts: readonly RemoteHostView[];
    owners: readonly string[];
    owner: string;
    name: string;
    description: string;
    visibility: RepoVisibility | null;
    /** What the host refused of the last try, of these very choices. */
    refused: 'cannotCreate' | 'repoExists' | null;
    nameError: string | null;
    /** A name to use instead of one the host has. */
    suggested?: string | null;
    /** An account's picture. */
    picture: (host: RemoteHostView) => string | null;
    /** This repository's name: its history goes there. */
    repoName: string;
    onhost: (hostId: string) => void;
    onowner: (owner: string) => void;
    onname: (name: string) => void;
    ondescription: (text: string) => void;
    onvisibility: (visibility: RepoVisibility) => void;
  }

  let {
    host,
    hosts,
    owners,
    owner,
    name,
    description,
    visibility,
    refused,
    nameError,
    suggested = null,
    picture,
    repoName,
    onhost,
    onowner,
    onname,
    ondescription,
    onvisibility,
  }: Props = $props();
  const t = i18n.t;

  const ICONS = { private: Lock, public: Globe, internal: Building2 } as const;
  const WORDS = {
    private: 'git.addRemote.private',
    public: 'git.addRemote.public',
    internal: 'git.addRemote.internal',
  } as const;

  /** Internal on GitHub is an organization's. */
  let visibilities = $derived(
    host.visibilities.filter(
      (v) =>
        !(host.kind === 'github' && v === 'internal' && owner.toLowerCase() === host.login.toLowerCase()),
    ),
  );
  /** Where it will be: `github.com/owner/name`. */
  let where = $derived(name === '' ? '' : `${host.address.split('/')[0] ?? host.address}/${owner}/${name}`);
  const label = 'text-label font-medium text-muted';
</script>

<div class="grid gap-3.5" data-remote-form>
  {#if hosts.length > 1}
    <Field label={t('git.addRemote.on')}>
      {#snippet children({ id })}
        <Select
          {id}
          value={host.hostId}
          label={t('git.addRemote.on')}
          width="full"
          items={hosts.map((h) => ({
            value: h.hostId,
            label: `${visibleText(h.login || h.name)} · ${h.name}`,
          }))}
          onchange={onhost}
          data-remote-on
        >
          {#snippet mark(value, size)}
            {@const of = hosts.find((h) => h.hostId === value)}
            {#if of}
              <HostAccount
                name={of.login || of.name}
                picture={picture(of)}
                kind={of.kind}
                size={size === 24 ? 22 : 18}
              />
            {/if}
          {/snippet}
        </Select>
      {/snippet}
    </Field>
  {/if}
  <div class="grid gap-1.5">
    <Field label={t('git.addRemote.owner')}>
      {#snippet children({ id })}
        <Select
          {id}
          value={owner}
          label={t('git.addRemote.owner')}
          width="full"
          items={owners.map((o) => ({ value: o, label: visibleText(o) }))}
          tone={refused === 'cannotCreate' ? 'attention' : undefined}
          onchange={onowner}
          data-remote-owner-select
        >
          {#snippet mark(value, size)}
            {@const mine = value.toLowerCase() === host.login.toLowerCase()}
            <HostAccount
              name={value}
              picture={mine ? picture(host) : null}
              square={!mine}
              size={size === 24 ? 22 : 18}
            />
          {/snippet}
        </Select>
      {/snippet}
    </Field>
    {#if refused === 'cannotCreate'}
      <p class="flex items-start gap-1.5 text-label text-error" role="alert">
        <CircleAlert size={14} class="mt-px shrink-0" />
        <span>
          {t('git.addRemote.cannotCreate', { login: visibleText(host.login), owner: visibleText(owner) })}
        </span>
      </p>
    {/if}
  </div>
  <Field label={t('git.addRemote.name')} error={nameError} hint={nameError ? undefined : visibleText(where)}>
    {#snippet children({ id, describedby, invalid })}
      <Input
        bind:value={() => name, onname}
        {id}
        {invalid}
        maxlength={100}
        aria-describedby={describedby}
        data-remote-new-name
      />
    {/snippet}
  </Field>
  {#if suggested}
    <div class="-mt-2">
      <Button variant="link" size="sm" onclick={() => onname(suggested)} data-remote-free-name>
        {t('git.addRemote.useName', { name: visibleText(suggested) })}
      </Button>
    </div>
  {/if}
  <Field label={`${t('git.addRemote.description')} · ${t('git.addRemote.optional')}`}>
    {#snippet children({ id, describedby })}
      <Input
        bind:value={() => description, ondescription}
        {id}
        maxlength={350}
        aria-describedby={describedby}
      />
    {/snippet}
  </Field>
  <div class="grid justify-items-start gap-1.5">
    <span class={label}>{t('git.addRemote.visibility')}</span>
    {#if visibilities.length > 0 && visibility !== null}
      <Segmented
        value={visibility}
        label={t('git.addRemote.visibility')}
        items={visibilities.map((v) => ({ value: v, label: t(WORDS[v]), icon: ICONS[v] }))}
        onchange={onvisibility}
      />
    {:else}
      <span class="text-row text-faint">{t('git.addRemote.projectDecides')}</span>
    {/if}
  </div>
  <div class="flex items-start gap-2 rounded-md bg-info-soft px-2.5 py-2 text-label text-muted">
    <Info size={14} class="mt-px shrink-0 text-info" />
    <span>{t('git.addRemote.startsEmpty', { repo: visibleText(repoName) })}</span>
  </div>
</div>
