<script lang="ts">
  // Add a remote: three ways in three tabs. From your integrations lists what the integrations of the
  // repository's Git profile reach (one of them, or one owner, chosen beside the search); New
  // repository makes one on an integration that can; By address takes a typed one. Under each the
  // remote's name, and at the foot one line that says, and opens, the kind of address and what follows
  // the adding (a fetch, or the push of a new repository). The hosts are asked when it opens; nothing
  // is added, made or pushed but by its button, and the push only when ticked. Publish is this dialog
  // on New repository with the push ticked (or, with no integration that makes one, on an address
  // that is pushed to); the branch follows what it pushed.
  import { onDestroy, untrack } from 'svelte';
  import {
    Button,
    Checkbox,
    CutText,
    Dialog,
    HostAccount,
    Input,
    LoadingState,
    Pressable,
    Segmented,
    Tabs,
  } from '$lib/components/ui';
  import { ChevronDown, ChevronUp, Link, Plus, Settings } from '$lib/components/ui/icons';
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
  const uid = $props.id();
  const now = Date.now();

  const model = new AddRemote(untrack(() => repo.id));
  void model.open();
  onDestroy(() => model.close());

  // ---- Where, and what is chosen ----

  type Tab = 'list' | 'create' | 'address';
  let tab = $state<Tab>('list');
  /** What the list shows: all the integrations, one of them, or one owner of one. */
  let source = $state.raw<Source>({ kind: 'all' });
  let text = $state('');
  let picked = $state.raw<Listed | null>(null);
  let address = $state('');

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
  let known = $derived(model.hosts !== null || model.hostsFailed !== null);

  // The repository a remote was forked from stands chosen once it is known, unless something is.
  $effect(() => {
    const suggestion = model.suggested({ kind: 'all' }, '');
    if (suggestion && untrack(() => picked === null) && takenBy(suggestion) === null) picked = suggestion;
  });

  // ---- The new repository ----

  /** The folder's name, as the hosts take names. */
  const folderName = untrack(() =>
    repo.view.name
      .replace(/[^A-Za-z0-9._-]/gu, '-')
      .replace(/^[.-]+|[.-]+$/gu, '')
      .slice(0, 100),
  );
  /** The integration it is made on; null: the first that can. */
  let createOn = $state<string | null>(null);
  let owner = $state('');
  let newName = $state(folderName);
  let description = $state('');
  let visibility = $state<RepoVisibility | null>(null);
  let push = $state(untrack(() => publish));
  let createProtocol = $state<'ssh' | 'https' | null>(null);
  let creating = $state(false);
  let refused = $state.raw<{
    code: 'cannotCreate' | 'repoExists';
    hostId: string;
    owner: string;
    name: string;
  } | null>(null);
  let createHost = $derived(creatable.find((h) => h.hostId === createOn) ?? creatable[0]);
  let owners = $derived(createHost ? model.owners(createHost) : []);
  let ownerNow = $derived(owners.find((o) => o.toLowerCase() === owner.toLowerCase()) ?? owners[0] ?? '');
  let visibilityNow = $derived(
    createHost && createHost.visibilities.length > 0
      ? visibility !== null && createHost.visibilities.includes(visibility)
        ? visibility
        : (createHost.visibilities[0] ?? null)
      : null,
  );
  /** SSH where the profile signs in to the host with a key. */
  let createProtocolNow = $derived(createProtocol ?? (createHost?.ssh ? 'ssh' : 'https'));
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

  function show(next: Tab) {
    // A new one goes where the list looks, where that integration can make one.
    if (next === 'create' && tab !== 'create' && source.kind === 'host') {
      if (model.host(source.hostId)?.canCreate) createOn = source.hostId;
      if (source.owner !== null) owner = source.owner;
    }
    tab = next;
  }

  // Publish starts on New repository once the hosts are known; without an integration that makes
  // one, on an address.
  let started = false;
  $effect(() => {
    if (!publish || started || !known) return;
    started = true;
    untrack(() => show(creatable.length > 0 ? 'create' : 'address'));
  });

  // ---- The remote ----

  type Pane = 'list' | 'create' | 'address' | 'signedOut' | 'gitOnly' | 'none';
  let pane = $derived.by((): Pane => {
    if (tab === 'address') return 'address';
    if (tab === 'create') return createHost ? 'create' : 'none';
    if (host?.access === 'signedOut') return 'signedOut';
    if (host?.access === 'gitOnly') return 'gitOnly';
    return 'list';
  });

  let edited = $state<string | null>(null);
  let suggestion = $derived.by((): { name: string; why: NameWhy } => {
    if (pane === 'create' && createHost) return suggestName(taken, ownerNow, false);
    if (pane === 'address') {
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

  /** Publish of an address pushes the branch there, which then follows it. */
  let pushesAddress = $derived(publish && pane === 'address');
  /** What follows the adding is the push of a branch, not a fetch. */
  let pushes = $derived(pane === 'create' || pushesAddress);
  let branchName = $derived(visibleText(head?.branch ?? ''));

  // ---- The line at the foot: the kind of address and what follows ----

  let more = $state(false);
  let summary = $derived.by(() => {
    const parts: string[] = [];
    if (pane === 'list' && picked)
      parts.push(t(protocolNow === 'ssh' ? 'git.addRemote.ssh' : 'git.addRemote.https'));
    if (pane === 'create')
      parts.push(t(createProtocolNow === 'ssh' ? 'git.addRemote.ssh' : 'git.addRemote.https'));
    if (pushes)
      parts.push(
        push && pushable ? t('git.addRemote.sumPush', { branch: branchName }) : t('git.addRemote.sumNoPush'),
      );
    else parts.push(t(fetchAfter ? 'git.addRemote.sumFetch' : 'git.addRemote.sumNoFetch'));
    const line = parts.join(' · ');
    return line.charAt(0).toUpperCase() + line.slice(1);
  });

  // ---- What the button does ----

  let ready = $derived.by(() => {
    if (remoteName.trim() === '' || nameError !== null) return false;
    if (pane === 'list') return picked !== null && pickedAddress !== null && takenBy(picked) === null;
    if (pane === 'address') return address.trim() !== '' && addressProblem(address) === null;
    if (pane === 'create')
      return validRepoName(newName) && ownerNow !== '' && refusedNow === null && !creating;
    return false;
  });
  /** What the button waits for that nothing on the form says yet. */
  let waits = $derived.by((): string | undefined => {
    if (pane === 'list' && picked === null) return t('git.addRemote.pick');
    if (pane === 'address' && address.trim() === '') return t('git.addRemote.typeAddress');
    if (pane === 'create' && newName === '') return t('git.addRemote.typeName');
    if ((pane === 'list' || pane === 'address' || pane === 'create') && remoteName.trim() === '')
      return t('git.addRemote.nameRemote');
    return undefined;
  });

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
        ssh: createProtocolNow === 'ssh',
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

  let tabs = $derived([
    { value: 'list' as const, label: t('git.addRemote.tabList') },
    {
      value: 'create' as const,
      label: t('git.addRemote.newRepo'),
      why: known && creatable.length === 0 ? t('git.addRemote.noCreator') : undefined,
    },
    { value: 'address' as const, label: t('git.addRemote.tabAddress') },
  ]);
  const row = 'flex min-w-0 items-center gap-2.5';
  const label = 'w-24 shrink-0 text-row text-muted';
</script>

{#snippet hostState()}
  {#if host}
    <div
      class="flex flex-1 flex-col items-center justify-center gap-2.5 rounded-md border border-line px-9 py-6 text-center"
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
        <Button variant="ghost" size="sm" icon={Link} onclick={() => show('address')}>
          {t('git.addRemote.tabAddress')}
        </Button>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet about()}
  {#if model.hostsFailed !== null}
    <span class="text-error">{t('git.dialog.hostsFailed', { reason: visibleText(model.hostsFailed) })}</span>
  {:else if model.hosts && model.hosts.profileId === null}
    {t('git.addRemote.noProfile')}
  {:else if profile}
    {t('git.addRemote.profileOf')}
    <span class="font-medium text-fg">{visibleText(profile)}</span> ·
    <Pressable class="link rounded-xs" onclick={settings} data-remote-manage>
      {t('git.addRemote.manage')}
    </Pressable>
  {/if}
{/snippet}

<Dialog
  {open}
  title={t(publish ? 'git.dialog.publish' : 'git.addRemote.title', { repo: visibleText(repo.view.name) })}
  description={known ? about : undefined}
  size="xl"
  steady
  busy={creating}
  {onclose}
  data-add-remote
>
  <Tabs
    value={tab}
    label={t('git.addRemote.sources')}
    items={tabs}
    controls="{uid}-panel"
    onchange={show}
    inset="dialog"
    class="-mt-1.5"
    data-remote-tabs
  />
  <div
    id="{uid}-panel"
    role="tabpanel"
    aria-label={tabs.find((one) => one.value === tab)?.label}
    class={['flex min-w-0 shrink-0 flex-col gap-2.5', tab === 'list' ? 'h-[316px]' : 'min-h-[316px]']}
    data-remote-pane={pane}
  >
    {#if tab === 'list'}
      <RepoList
        {model}
        {source}
        {text}
        picked={picked?.key ?? null}
        {takenBy}
        {now}
        ontext={(v) => (text = v)}
        onpick={(listed) => (picked = listed)}
        onsource={(next) => (source = next)}
        onconnect={connect}
        onsettings={settings}
        blocked={pane === 'signedOut' || pane === 'gitOnly' ? hostState : undefined}
      />
    {:else if pane === 'create' && createHost}
      <NewRepoForm
        host={createHost}
        hosts={creatable}
        {owners}
        owner={ownerNow}
        name={newName}
        {description}
        visibility={visibilityNow}
        refused={refusedNow}
        nameError={newNameError}
        suggested={freeNow}
        picture={(h) => model.picture(h)}
        repoName={repo.view.name}
        onhost={(id) => (createOn = id)}
        onowner={(o) => (owner = o)}
        onname={(n) => (newName = n)}
        ondescription={(d) => (description = d)}
        onvisibility={(v) => (visibility = v)}
      />
    {:else if pane === 'address'}
      <AddressCheck
        repoId={repo.id}
        {address}
        {profile}
        hosts={model.hosts?.hosts ?? []}
        onaddress={(a) => (address = a)}
      />
    {:else if pane === 'none'}
      {#if !known}
        <LoadingState scale="row" />
      {:else}
        <div class="flex flex-1 flex-col items-center justify-center gap-2.5 px-9 text-center">
          <p class="text-muted">{t('git.addRemote.noCreator')}</p>
          <div class="flex flex-wrap justify-center gap-2">
            <Button size="sm" icon={Plus} onclick={connect}>{t('git.addRemote.connect')}</Button>
            <Button variant="ghost" size="sm" icon={Settings} onclick={settings}>
              {t('git.addRemote.openSettings')}
            </Button>
          </div>
        </div>
      {/if}
    {/if}
  </div>

  {#if pane === 'list' || pane === 'create' || pane === 'address'}
    <div class={row} data-remote-foot>
      <label for="{uid}-name" class={label}>{t('git.addRemote.remoteName')}</label>
      <Input
        id="{uid}-name"
        bind:value={() => remoteName, (v) => (edited = v)}
        size="sm"
        class="w-[170px] shrink-0"
        maxlength={255}
        invalid={nameError !== null}
        aria-describedby="{uid}-name-hint"
        data-remote-name
      />
      <CutText
        id="{uid}-name-hint"
        text={nameError ?? nameHint ?? ''}
        tip
        class={['text-label', nameError ? 'text-error' : 'text-faint']}
      />
    </div>
    {#if more}
      <div id="{uid}-more" class="grid gap-2.5 rounded-md border border-line px-3 py-2.5" data-remote-more>
        {#if pane === 'list'}
          <div class={row}>
            <span class={label}>{t('git.addRemote.address')}</span>
            <Segmented
              value={protocolNow}
              label={t('git.addRemote.protocol')}
              size="sm"
              disabled={picked === null}
              items={[
                {
                  value: 'ssh',
                  label: t('git.addRemote.ssh'),
                  disabled: picked !== null && !picked.repo.ssh,
                },
                {
                  value: 'https',
                  label: t('git.addRemote.https'),
                  disabled: picked !== null && !picked.repo.https,
                },
              ]}
              onchange={(v) => (protocol = v)}
            />
            <CutText
              text={pickedAddress ? visibleText(pickedAddress) : ''}
              tip
              class="flex-1 mono text-code text-muted"
              data-remote-address
            />
          </div>
        {:else if pane === 'create'}
          <div class={row}>
            <span class={label}>{t('git.addRemote.address')}</span>
            <Segmented
              value={createProtocolNow}
              label={t('git.addRemote.protocol')}
              size="sm"
              items={[
                { value: 'ssh', label: t('git.addRemote.ssh') },
                { value: 'https', label: t('git.addRemote.https') },
              ]}
              onchange={(v) => (createProtocol = v)}
              data-remote-protocol
            />
          </div>
        {/if}
        <div class={row}>
          <span class={label}>{t('git.addRemote.then')}</span>
          {#if pushes}
            <Checkbox
              size="sm"
              checked={push && pushable}
              disabled={!pushable}
              why={pushable ? undefined : t('git.addRemote.pushNothing')}
              onchange={(on) => (push = on)}
              data-remote-push
            >
              {t('git.addRemote.push', { branch: branchName })}
            </Checkbox>
          {:else}
            <Checkbox size="sm" checked={fetchAfter} onchange={(on) => (fetchAfter = on)} data-remote-fetch>
              {t('git.addRemote.fetch')}
            </Checkbox>
          {/if}
        </div>
      </div>
    {/if}
  {/if}

  {#snippet aside()}
    {#if pane === 'list' || pane === 'create' || pane === 'address'}
      {@const Chevron = more ? ChevronUp : ChevronDown}
      <!-- A link whose words start where the content does; it opens and closes the choices it
        names, and its chevron says which. -->
      <Button
        variant="link"
        size="sm"
        class="min-w-0 shrink"
        aria-expanded={more}
        aria-controls={more ? `${uid}-more` : undefined}
        onclick={() => (more = !more)}
        data-remote-options
      >
        <CutText text={summary} />
        <Chevron size={12} class="shrink-0" />
      </Button>
    {/if}
  {/snippet}
  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={creating} onclick={onclose}>{t('ui.cancel')}</Button>
    <Button
      variant="primary"
      disabled={!ready}
      busy={creating}
      why={waits}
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
