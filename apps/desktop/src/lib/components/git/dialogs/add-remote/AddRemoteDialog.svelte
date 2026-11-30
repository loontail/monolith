<script lang="ts">
  // Add a remote: on the left where the repository is (every integration of the repository's Git
  // profile, one of them and its owners, a typed address), on the right what is there or the form
  // of a new one, under both the remote's name and its address. The hosts are asked when it opens;
  // nothing is added, made or pushed but by its button, and the push after Create and add only when
  // ticked. Publish is this dialog on New repository with the push ticked (or, with no integration
  // that makes one, on an address that is pushed to); the branch follows what it pushed.
  import { onDestroy, untrack } from 'svelte';
  import { Button, Checkbox, Dialog, HostAccount, Input, Segmented, Select } from '$lib/components/ui';
  import { Link, Settings } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitProfiles } from '$lib/git-profiles';
  import type { RepoVisibility } from '$lib/git/api';
  import {
    addressKey,
    addressOf,
    freeName,
    suggestName,
    type Listed,
    type NameWhy,
    type Source,
  } from '$lib/git/addRemote';
  import { AddRemote } from '$lib/git/addRemote.svelte';
  import { addressProblem, validName, validRepoName } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { connectHost } from '$lib/git/signin';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import AddressCheck from './AddressCheck.svelte';
  import NewRepoForm from './NewRepoForm.svelte';
  import RemoteSources from './RemoteSources.svelte';
  import RepoList from './RepoList.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    /** Publish: it starts on New repository, the push ticked. */
    publish?: boolean;
    onclose: () => void;
  }

  let { open, repo, publish = false, onclose }: Props = $props();
  const t = i18n.t;
  const now = Date.now();

  const model = new AddRemote(untrack(() => repo.id));
  void model.open();
  onDestroy(() => model.close());

  // ---- Where, and what is chosen ----

  let source = $state.raw<Source>({ kind: 'all' });
  let mode = $state<'list' | 'create'>('list');
  let text = $state('');
  let picked = $state.raw<Listed | null>(null);
  let address = $state('');
  let innerWidth = $state(1280);
  let narrow = $derived(innerWidth < 800);

  let remotes = $derived(repo.detail?.remotes ?? []);
  let taken = $derived(remotes.map((r) => r.name));
  let keys = $derived(
    new Map(
      remotes.flatMap((r) =>
        [r.address, r.pushAddress].filter((a) => a !== null).map((a) => [addressKey(a), r.name]),
      ),
    ),
  );
  /** The remote here that is this repository already. */
  function takenBy(listed: Listed): string | null {
    for (const a of [listed.repo.https, listed.repo.ssh]) {
      const name = a ? keys.get(addressKey(a)) : undefined;
      if (name) return name;
    }
    return null;
  }

  let host = $derived(source.kind === 'host' ? model.host(source.hostId) : undefined);
  let creatable = $derived(model.ready.filter((h) => h.canCreate));
  let profile = $derived(model.hosts?.profile ?? null);

  // The repository a remote was forked from stands chosen once it is known, unless something is.
  $effect(() => {
    const suggestion = model.suggested({ kind: 'all' }, '');
    if (suggestion && untrack(() => picked === null) && takenBy(suggestion) === null) picked = suggestion;
  });

  function choose(next: Source) {
    source = next;
    if (next.kind !== 'host' || model.host(next.hostId)?.canCreate !== true) mode = 'list';
    if (mode === 'create' && next.kind === 'host' && next.owner !== null) owner = next.owner;
  }

  // ---- The new repository ----

  /** The folder's name, as the hosts take names. */
  const folderName = untrack(() =>
    repo.view.name
      .replace(/[^A-Za-z0-9._-]/gu, '-')
      .replace(/^[.-]+|[.-]+$/gu, '')
      .slice(0, 100),
  );
  let owner = $state('');
  let newName = $state(folderName);
  let description = $state('');
  let visibility = $state<RepoVisibility | null>(null);
  let push = $state(untrack(() => publish));
  let useHttps = $state<boolean | null>(null);
  let creating = $state(false);
  let refused = $state.raw<{
    code: 'cannotCreate' | 'repoExists';
    hostId: string;
    owner: string;
    name: string;
  } | null>(null);
  let createHost = $derived(host?.canCreate ? host : undefined);
  let owners = $derived(createHost ? model.owners(createHost) : []);
  let ownerNow = $derived(owners.find((o) => o.toLowerCase() === owner.toLowerCase()) ?? owners[0] ?? '');
  let visibilityNow = $derived(
    createHost && createHost.visibilities.length > 0
      ? visibility !== null && createHost.visibilities.includes(visibility)
        ? visibility
        : (createHost.visibilities[0] ?? null)
      : null,
  );
  let refusedNow = $derived(
    refused && createHost && refused.hostId === createHost.hostId
      ? refused.code === 'cannotCreate' && refused.owner === ownerNow
        ? ('cannotCreate' as const)
        : refused.code === 'repoExists' && refused.owner === ownerNow && refused.name === newName
          ? ('repoExists' as const)
          : null
      : null,
  );
  let newNameError = $derived(
    newName !== '' && !validRepoName(newName)
      ? t('git.dialog.badName')
      : refusedNow === 'repoExists'
        ? t('git.dialog.nameTaken')
        : null,
  );
  /** A name the host has: the next one is offered. */
  let freeNow = $derived(refusedNow === 'repoExists' ? freeName(newName) : null);
  let head = $derived(repo.head);
  let pushable = $derived(head?.kind === 'branch' && head.oid !== null);

  function startCreate() {
    const into = createHost ?? creatable[0];
    if (!into) return;
    if (source.kind !== 'host' || source.hostId !== into.hostId)
      source = { kind: 'host', hostId: into.hostId, owner: null };
    if (source.kind === 'host' && source.owner !== null) owner = source.owner;
    mode = 'create';
  }

  // Publish starts on New repository once the hosts are known; without an integration that makes
  // one, on an address.
  let started = false;
  $effect(() => {
    if (!publish || started || (model.hosts === null && model.hostsFailed === null)) return;
    started = true;
    untrack(() => {
      if (creatable.length > 0) startCreate();
      else source = { kind: 'address' };
    });
  });

  // ---- The remote ----

  let edited = $state<string | null>(null);
  let suggestion = $derived.by((): { name: string; why: NameWhy } => {
    if (mode === 'create' && createHost) return suggestName(taken, ownerNow, false);
    if (source.kind === 'address') {
      const key = addressKey(address);
      const path = key.split('/').slice(1, -1).join('/');
      return suggestName(taken, address.trim() === '' || path === '' ? null : path, false);
    }
    const parent = model.parent;
    const isParent =
      picked !== null && parent !== null && picked.key === model.suggested({ kind: 'all' }, '')?.key;
    return suggestName(taken, picked?.repo.owner ?? null, isParent && parent !== null);
  });
  let remoteName = $derived(edited ?? suggestion.name);
  let nameError = $derived.by(() => {
    const name = remoteName.trim();
    if (name === '') return null;
    if (!validName(name)) return t('git.dialog.badName');
    return taken.includes(name) ? t('git.dialog.takenRemote') : null;
  });
  const HINTS: Readonly<Record<Exclude<NameWhy, null>, MessageKey>> = {
    parent: 'git.addRemote.hintParent',
    parentTaken: 'git.addRemote.hintParentTaken',
    owner: 'git.addRemote.hintOwner',
  };
  let nameHint = $derived(edited === null && suggestion.why ? t(HINTS[suggestion.why]) : null);

  /** SSH where the profile signs in to the host with a key. */
  let protocol = $state<'ssh' | 'https' | null>(null);
  let protocolNow = $derived(protocol ?? (picked?.host.ssh ? 'ssh' : 'https'));
  let pickedAddress = $derived(picked ? addressOf(picked.repo, protocolNow === 'ssh') : null);
  let fetchAfter = $state(true);

  // ---- What the button does ----

  type Pane = 'list' | 'create' | 'address' | 'signedOut' | 'gitOnly';
  let pane = $derived.by((): Pane => {
    if (source.kind === 'address') return 'address';
    if (host?.access === 'signedOut') return 'signedOut';
    if (host?.access === 'gitOnly') return 'gitOnly';
    return mode === 'create' && createHost ? 'create' : 'list';
  });

  let ready = $derived.by(() => {
    if (remoteName.trim() === '' || nameError !== null) return false;
    if (pane === 'list') return picked !== null && pickedAddress !== null && takenBy(picked) === null;
    if (pane === 'address') return address.trim() !== '' && addressProblem(address) === null;
    if (pane === 'create')
      return validRepoName(newName) && ownerNow !== '' && refusedNow === null && !creating;
    return false;
  });

  /** Publish of an address pushes the branch there, which then follows it. */
  let pushesAddress = $derived(publish && pane === 'address');

  async function add(to: string) {
    const name = remoteName.trim();
    const pushing = pushesAddress && push && pushable;
    onclose();
    const done = await repo.act({ op: 'remoteAdd', name, address: to });
    if (done?.kind !== 'done') return;
    if (pushing) void repo.act({ op: 'push' });
    else if (fetchAfter && !pushesAddress) repo.fetch(name);
  }

  async function create() {
    if (!createHost) return;
    const tried = { hostId: createHost.hostId, owner: ownerNow, name: newName };
    creating = true;
    const result = await repo.act({
      op: 'remoteCreate',
      to: {
        hostId: createHost.hostId,
        owner: ownerNow,
        name: newName,
        description: description.trim(),
        visibility: visibilityNow,
        remote: remoteName.trim(),
        ssh: !(useHttps ?? !createHost.ssh),
        push: push && pushable,
      },
    });
    creating = false;
    if (
      result?.kind === 'failed' &&
      (result.failure.code === 'cannotCreate' || result.failure.code === 'repoExists')
    ) {
      // The host refused these choices: the form says it where they were made.
      repo.dismissed();
      refused = { code: result.failure.code, ...tried };
      return;
    }
    onclose();
  }

  function submit() {
    if (!ready) return;
    if (pane === 'create') void create();
    else if (pane === 'address') void add(address.trim());
    else if (pickedAddress) void add(pickedAddress);
  }

  function settings() {
    onclose();
    gitProfiles.openSettings(model.hosts?.profileId ?? null);
  }

  function connect() {
    onclose();
    connectHost(repo);
  }

  let sources = $derived([
    { value: 'all', label: t('git.addRemote.all') },
    ...(model.hosts?.hosts ?? []).map((h) => ({
      value: h.hostId,
      label: `${visibleText(h.login)} · ${h.name}`,
    })),
    { value: 'address', label: t('git.addRemote.enterAddress') },
  ]);
</script>

<svelte:window bind:innerWidth />

<Dialog
  {open}
  title={t(publish ? 'git.dialog.publish' : 'git.addRemote.title', { repo: visibleText(repo.view.name) })}
  size={narrow ? 'xl' : 'wide'}
  steady
  busy={creating}
  {onclose}
  data-add-remote
>
  <p class="-mt-2 text-label text-muted">
    {#if model.hostsFailed !== null}
      <span class="text-error">
        {t('git.dialog.hostsFailed', { reason: visibleText(model.hostsFailed) })}
      </span>
    {:else if model.hosts && model.hosts.profileId === null}
      {t('git.addRemote.noProfile')}
    {:else if profile}
      {t('git.addRemote.profileOf')} <span class="font-medium text-fg">{visibleText(profile)}</span>
    {/if}
  </p>
  {#if narrow}
    <Select
      value={source.kind === 'host' ? source.hostId : source.kind}
      label={t('git.addRemote.sources')}
      width="full"
      items={sources}
      onchange={(v) =>
        choose(v === 'all' || v === 'address' ? { kind: v } : { kind: 'host', hostId: v, owner: null })}
    />
  {/if}
  <div
    class={[
      'grid h-[420px] shrink-0 overflow-hidden rounded-md border border-line',
      narrow ? 'grid-cols-1' : 'grid-cols-[222px_minmax(0,1fr)]',
    ]}
  >
    {#if !narrow}
      <div class="flex min-h-0 flex-col border-r border-line">
        <RemoteSources {model} {source} onsource={choose} onconnect={connect} />
      </div>
    {/if}
    <div class="flex min-h-0 min-w-0 flex-col" data-remote-pane={pane}>
      {#if pane === 'list'}
        <RepoList
          {model}
          {source}
          {text}
          picked={picked?.key ?? null}
          {takenBy}
          newWhy={creatable.length === 0 ? t('git.addRemote.noCreator') : null}
          {now}
          ontext={(v) => (text = v)}
          onpick={(listed) => (picked = listed)}
          onnew={startCreate}
          onsettings={settings}
        />
      {:else if pane === 'create' && createHost}
        <NewRepoForm
          host={createHost}
          {owners}
          owner={ownerNow}
          name={newName}
          {description}
          visibility={visibilityNow}
          refused={refusedNow}
          nameError={newNameError}
          suggested={freeNow}
          picture={model.picture(createHost)}
          repoName={repo.view.name}
          onowner={(o) => (owner = o)}
          onname={(n) => (newName = n)}
          ondescription={(d) => (description = d)}
          onvisibility={(v) => (visibility = v)}
          onback={() => (mode = 'list')}
        />
      {:else if pane === 'address'}
        <AddressCheck
          repoId={repo.id}
          {address}
          {profile}
          hosts={model.hosts?.hosts ?? []}
          onaddress={(a) => (address = a)}
        />
      {:else if host}
        <div
          class="flex h-full flex-col items-center justify-center gap-2.5 px-9 py-6 text-center"
          data-remote-state={pane}
        >
          <HostAccount name={host.login || host.name} picture={host.picture} kind={host.kind} size={40} />
          <div class="font-semibold">
            {pane === 'signedOut'
              ? t('git.addRemote.expiredTitle', { address: visibleText(host.address) })
              : t('git.addRemote.gitOnlyTitle', { login: visibleText(host.login), host: host.name })}
          </div>
          <p class="text-label text-muted">
            {pane === 'signedOut'
              ? t('git.addRemote.expiredText', { login: visibleText(host.login), host: host.name })
              : t('git.addRemote.gitOnlyText')}
          </p>
          <div class="flex flex-wrap justify-center gap-2">
            <Button size="sm" icon={Settings} onclick={settings}>{t('git.addRemote.openSettings')}</Button>
            <Button variant="ghost" size="sm" icon={Link} onclick={() => choose({ kind: 'address' })}>
              {t('git.addRemote.enterAddress')}
            </Button>
          </div>
        </div>
      {/if}
    </div>
  </div>

  {#if pane === 'list' || pane === 'create' || pane === 'address'}
    <div class="grid gap-2" data-remote-foot>
      <div class="flex min-w-0 items-center gap-2.5">
        <label for="add-remote-name" class="w-24 shrink-0 text-row">{t('git.addRemote.remoteName')}</label>
        <Input
          id="add-remote-name"
          bind:value={() => remoteName, (v) => (edited = v)}
          size="sm"
          class="w-[170px] shrink-0"
          maxlength={255}
          invalid={nameError !== null}
          aria-describedby="add-remote-name-hint"
          data-remote-name
        />
        <span
          id="add-remote-name-hint"
          class={['min-w-0 truncate text-label', nameError ? 'text-error' : 'text-faint']}
        >
          {nameError ?? nameHint ?? ''}
        </span>
      </div>
      {#if pane === 'list'}
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="w-24 shrink-0 text-row">{t('git.addRemote.address')}</span>
          <Segmented
            value={protocolNow}
            label={t('git.addRemote.protocol')}
            size="sm"
            disabled={picked === null}
            items={[
              { value: 'ssh', label: t('git.addRemote.ssh'), disabled: picked !== null && !picked.repo.ssh },
              {
                value: 'https',
                label: t('git.addRemote.https'),
                disabled: picked !== null && !picked.repo.https,
              },
            ]}
            onchange={(v) => (protocol = v)}
          />
          <span class="mono min-w-0 flex-1 truncate text-code text-muted" data-remote-address>
            {pickedAddress ? visibleText(pickedAddress) : ''}
          </span>
          <Checkbox size="sm" checked={fetchAfter} onchange={(on) => (fetchAfter = on)}>
            {t('git.addRemote.fetch')}
          </Checkbox>
        </div>
      {:else if pane === 'create' && createHost}
        <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <span class="w-24 shrink-0 text-row">{t('git.addRemote.then')}</span>
          <Checkbox
            size="sm"
            checked={push && pushable}
            disabled={!pushable}
            why={pushable ? undefined : t('git.addRemote.pushNothing')}
            onchange={(on) => (push = on)}
            data-remote-push
          >
            {t('git.addRemote.push', { branch: visibleText(head?.branch ?? '') })}
          </Checkbox>
          <Checkbox size="sm" checked={useHttps ?? !createHost.ssh} onchange={(on) => (useHttps = on)}>
            {t('git.addRemote.useHttps')}
          </Checkbox>
        </div>
      {:else if pushesAddress}
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="w-24 shrink-0 text-row">{t('git.addRemote.then')}</span>
          <Checkbox
            size="sm"
            checked={push && pushable}
            disabled={!pushable}
            why={pushable ? undefined : t('git.addRemote.pushNothing')}
            onchange={(on) => (push = on)}
            data-remote-push
          >
            {t('git.addRemote.push', { branch: visibleText(head?.branch ?? '') })}
          </Checkbox>
        </div>
      {:else}
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="w-24 shrink-0"></span>
          <Checkbox size="sm" checked={fetchAfter} onchange={(on) => (fetchAfter = on)}>
            {t('git.addRemote.fetch')}
          </Checkbox>
        </div>
      {/if}
    </div>
  {/if}

  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={creating} onclick={onclose}>{t('ui.cancel')}</Button>
    <Button
      variant="primary"
      disabled={!ready}
      busy={creating}
      why={pane === 'list' && picked === null ? t('git.addRemote.pick') : undefined}
      onclick={submit}
      data-remote-submit
    >
      {t(
        publish && push && (pane === 'create' || pane === 'address')
          ? 'git.dialog.publishDo'
          : pane === 'create'
            ? 'git.addRemote.create'
            : 'git.addRemote.add',
      )}
    </Button>
  {/snippet}
</Dialog>
