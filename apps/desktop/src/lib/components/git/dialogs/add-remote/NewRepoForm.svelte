<script lang="ts">
  // The right of Add a remote while it makes a repository on the integration chosen on the left:
  // the owner, the name with the address it will have, the description and who may see it, as the
  // host asks them. It starts empty. What the host refused stands where it was chosen; a name it has
  // offers the next one.
  import { Button, Field, HostAccount, HostLogo, Input, Segmented, Select } from '$lib/components/ui';
  import { Building2, ChevronLeft, CircleAlert, Globe, Info, Lock } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { RemoteHostView, RepoVisibility } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    host: RemoteHostView;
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
    /** The account's picture. */
    picture: string | null;
    /** This repository's name: its history goes there. */
    repoName: string;
    onowner: (owner: string) => void;
    onname: (name: string) => void;
    ondescription: (text: string) => void;
    onvisibility: (visibility: RepoVisibility) => void;
    onback: () => void;
  }

  let {
    host,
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
    onowner,
    onname,
    ondescription,
    onvisibility,
    onback,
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
</script>

<div class="flex h-[46px] shrink-0 items-center gap-2 border-b border-line px-2">
  <Button variant="ghost" size="sm" icon={ChevronLeft} onclick={onback}>{t('git.addRemote.list')}</Button>
  <span class="flex min-w-0 items-center gap-1 truncate text-label text-muted">
    {t('git.addRemote.newOn')}
    <HostLogo kind={host.kind} size={12} />
    {host.name} · {visibleText(host.login)}
  </span>
</div>

<div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5" data-remote-form>
  <div class="grid gap-1.5">
    <div class="flex min-h-[30px] min-w-0 items-center justify-between gap-3 text-row">
      <span class="shrink-0">{t('git.addRemote.owner')}</span>
      <Select
        value={owner}
        label={t('git.addRemote.owner')}
        items={owners.map((o) => ({ value: o, label: visibleText(o) }))}
        tone={refused === 'cannotCreate' ? 'attention' : undefined}
        onchange={onowner}
        data-remote-owner-select
      >
        {#snippet mark(value, size)}
          {@const mine = value.toLowerCase() === host.login.toLowerCase()}
          <HostAccount
            name={value}
            picture={mine ? picture : null}
            square={!mine}
            size={size === 24 ? 22 : 18}
          />
        {/snippet}
      </Select>
    </div>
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
        size="sm"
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
        size="sm"
        maxlength={350}
        aria-describedby={describedby}
      />
    {/snippet}
  </Field>
  <div class="flex min-h-[30px] min-w-0 items-center justify-between gap-3 text-row">
    <span class="shrink-0">{t('git.addRemote.visibility')}</span>
    {#if visibilities.length > 0 && visibility !== null}
      <Segmented
        value={visibility}
        label={t('git.addRemote.visibility')}
        size="sm"
        items={visibilities.map((v) => ({ value: v, label: t(WORDS[v]), icon: ICONS[v] }))}
        onchange={onvisibility}
      />
    {:else}
      <span class="text-label text-faint">{t('git.addRemote.projectDecides')}</span>
    {/if}
  </div>
  <div class="flex items-start gap-2 rounded-sm bg-info-soft px-2.5 py-2 text-label text-muted">
    <Info size={14} class="mt-px shrink-0 text-info" />
    <span>{t('git.addRemote.startsEmpty', { repo: visibleText(repoName) })}</span>
  </div>
</div>
