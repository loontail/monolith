<script lang="ts">
  // Clone a repository… of the project switcher, in two tabs. Your repositories lists what the
  // integrations of the Git profile beside the tabs reach (Add a remote's list, all of them at once);
  // Address takes a typed one. The profile is the one the core gives a clone beside the project the
  // side bar shows (of the typed address, on Address) until the user picks another, and the clone is
  // made as it. Under both tabs where it goes: In, a folder the user's projects already live in or one
  // picked in the system's picker, and the folder's name, the repository's until the user types
  // another. What stands there is asked as soon as both are known: an empty folder takes the clone,
  // anything else stops Clone and offers the next free name. Clone makes the folder (or takes the
  // empty one), adds it as a project and clones into it, as the Git tab's "Clone into this folder"
  // does an empty folder; then the project shows and a new one's card follows. A clone that failed
  // can be tried again into the same folder; Cancel then takes a project it made back out of
  // Monolith, and the core deletes the folder it made while it is empty. Another profile leaves the
  // list that shows, out of reach, until the other's lists are read.
  import { untrack } from 'svelte';
  import {
    Button,
    CutText,
    Dialog,
    Held,
    HostLogo,
    Input,
    LoadingState,
    Pressable,
    ProgressBar,
    Segmented,
    Select,
    Spinner,
    Steady,
  } from '@monolith/design-system';
  import { CircleAlert, CornerDownRight, Folder, Link, Settings } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git, gitOps } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitFailure } from '$lib/git/api';
  import { addressOf, type Listed } from '$lib/git/addRemote';
  import { AddRemote } from '$lib/git/addRemote.svelte';
  import { addressProblem, cloneName } from '$lib/git/names';
  import { Progress } from '$lib/git/ops.svelte';
  import { failureText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem, ProjectPlace } from '$lib/ipc/client';
  import { folderNameProblem, inFolder, parentFolder } from '$lib/projects/name';
  import { app, projects } from '$lib/stores';
  import IdentityPicker from '../git-profiles/IdentityPicker.svelte';
  import RepoList from '../git/dialogs/add-remote/RepoList.svelte';
  import AddressField from '../git/dialogs/AddressField.svelte';
  import { showProject } from '../shell/actions';

  const t = i18n.t;
  const uid = $props.id();
  const form = `${uid}-form`;
  /** How long a name rests before what stands at it is asked, ms. */
  const REST = 120;

  type Tab = 'list' | 'address';
  let open = $derived(projects.making?.kind === 'clone');
  let tab = $state<Tab>('list');
  let address = $state('');
  let text = $state('');
  let picked = $state.raw<Listed | null>(null);
  let place = $state('');
  /** Folders picked in the system's picker since it opened: the list offers them too. */
  let chosenPlaces = $state.raw<string[]>([]);
  /** The name the user typed, for the repository it was typed for. */
  let edited = $state.raw<{ for: string; name: string } | null>(null);
  /** The project it was opened beside: the core's answer of a profile is asked for a clone there. */
  let near = $state<string | null>(null);
  /** The user's pick of a Git profile; null: none picked. */
  let chosen = $state<string | null>(null);
  /** The profile the core gives a clone of `url`; the last answer stays while the next is asked. */
  let given = $state.raw<{ url: string; id: string | null } | null>(null);
  /** What the integrations of the listed profile reach. */
  let model = $state.raw<AddRemote | null>(null);
  /** What stands at a place and name, as last asked. */
  let checked = $state.raw<{ key: string; place: ProjectPlace | { error: string } } | null>(null);
  /** The project made for the clone, while the clone is not done; `known`: it was a project before. */
  let made = $state.raw<{ project: ProjectItem; known: boolean } | null>(null);
  let progress = $state.raw<Progress | null>(null);
  let failure = $state.raw<GitFailure | null>(null);
  /** Why the folder could not be made. */
  let refused = $state<string | null>(null);
  let making = $state(false);
  let now = $state(Date.now());
  let formEl = $state<HTMLFormElement | null>(null);
  /** The keys went where the dialog is typed in, this opening. */
  let placed = false;

  /** A profile has an integration that can list what it reaches. */
  const lists = () =>
    gitProfiles.profiles.some((p) => p.hosts.some((h) => h.method !== 'sshKey' && h.api !== 'gitOnly'));

  // Each opening starts afresh, beside the project it was opened from, on the list where there is one.
  let opened = false;
  $effect.pre(() => {
    if (open === opened) return;
    opened = open;
    untrack(() => model?.close());
    model = null;
    if (!open) return;
    // Read once the dialog is wanted (start reads them too), not while it waits closed.
    void gitProfiles.ensure();
    const beside = app.project(projects.making?.near ?? '') ?? app.projects[0];
    near = beside?.id ?? null;
    tab = untrack(lists) ? 'list' : 'address';
    address = '';
    text = '';
    picked = null;
    edited = null;
    chosen = null;
    given = null;
    checked = null;
    made = null;
    failure = null;
    refused = null;
    chosenPlaces = [];
    now = Date.now();
    place = beside ? parentFolder(beside.path) : '';
  });

  /** The address whose profile the core is asked for: none on the list, which is a profile's own. */
  let typed = $derived(tab === 'address' ? address.trim() : '');
  $effect(() => {
    const url = typed;
    const project = near;
    // A profile made or connected to a host meanwhile may be the answer now.
    void gitProfiles.profiles;
    if (!open || project === null) return;
    let ended = false;
    void gitProfiles.cloneProfile(project, url).then((id) => {
      if (!ended) given = { url, id };
    });
    return () => {
      ended = true;
    };
  });
  let answer = $derived(given ? (gitProfiles.view(given.id)?.id ?? null) : undefined);
  /**
   * What the profile button shows: the pick, else the core's answer (on the list, else the first
   * profile, whose integrations it lists); undefined until there is one.
   */
  let shown = $derived(
    gitProfiles.view(chosen)?.id ??
      (answer === undefined
        ? undefined
        : (answer ?? (tab === 'list' ? (gitProfiles.profiles[0]?.id ?? null) : null))),
  );
  /** What the clone is made as: an answer for another address is the core's to give again. */
  let profile = $derived(gitProfiles.view(chosen)?.id ?? (given?.url === typed ? (shown ?? null) : null));

  // The list shows what the profile's integrations reach, asked once it is shown for that profile.
  $effect(() => {
    const id = tab === 'list' && open ? profile : null;
    if (id === null || untrack(() => model?.profileId) === id) return;
    untrack(() => model?.close());
    const next = new AddRemote({ profile: id });
    model = next;
    picked = null;
    void next.open();
  });

  /**
   * The list that shows: the profile's once its hosts and their lists are read, or why its hosts
   * could not be; none before there is a profile to list.
   */
  const listing = new Held((): { model: AddRemote | null } | null => {
    const m = model;
    if (!m) return { model: null };
    if (m.hostsFailed !== null) return { model: m };
    if (!m.hosts) return null;
    const read = m.ready.every((h) => {
      const state = m.lists.get(h.hostId)?.state;
      return state !== undefined && state !== 'loading';
    });
    return read ? { model: m } : null;
  });
  /** Another profile's list is read: the one that shows stays, with its line. */
  let shownList = $derived({ value: listing.value, pending: listing.pending && !!listing.value?.model });

  // The keys start where the dialog is typed in, not on its tabs, where letters do nothing: the
  // list's search once the list shows (it comes later than the dialog), else the address. Once an
  // opening, and only from the tabs, where the dialog puts them: a place the user chose stays.
  $effect(() => {
    if (!open) {
      placed = false;
      return;
    }
    void tab;
    void shownList.value;
    placeKeys(10);
  });

  function placeKeys(frames: number): void {
    const field = formEl?.querySelector<HTMLElement>('[data-remote-search], [data-git-address]');
    const dialog = formEl?.closest<HTMLElement>('[role="dialog"]');
    if (placed || !field || !dialog) return;
    const at = document.activeElement;
    // The dialog gives the keys to its first control a frame after it shows.
    if (!dialog.contains(at)) {
      if (frames > 0) requestAnimationFrame(() => placeKeys(frames - 1));
      return;
    }
    placed = true;
    if (at === dialog || formEl?.querySelector('[data-clone-tabs]')?.contains(at))
      field.focus({ preventScroll: true });
  }

  /** The repository's name, as a folder's: the picked one's, or the address's. */
  let repoName = $derived(tab === 'list' ? (picked?.repo.name ?? '') : cloneName(address));
  let name = $derived(edited && edited.for === repoName ? edited.name : repoName);
  let folder = $derived(name.trim());
  let nameProblem = $derived(folderNameProblem(folder, t));
  let url = $derived(
    tab === 'list'
      ? picked
        ? addressOf(picked.repo, picked.host.ssh)
        : null
      : address.trim() !== '' && addressProblem(address) === null
        ? address.trim()
        : null,
  );

  // What stands at the place and the name, asked once both are there and rested a moment.
  let key = $derived(place && folder && nameProblem === null ? `${place}\n${folder}` : null);
  $effect(() => {
    const at = key;
    const [where, called] = [place, folder];
    if (!open || at === null || made) return;
    let ended = false;
    const timer = setTimeout(() => {
      void projects.place(where, called).then((found) => {
        if (!ended) checked = { key: at, place: found };
      });
    }, REST);
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  });
  let there = $derived(checked && checked.key === key ? checked.place : null);
  let taken = $derived(there && 'kind' in there && there.kind === 'taken' ? there : null);
  let placeError = $derived(there && 'error' in there ? there.error : null);
  let into = $derived(made ? made.project.path : key ? inFolder(place, folder) : null);

  let busy = $derived(making || progress !== null);
  let locked = $derived(busy || made !== null);
  let valid = $derived(url !== null && key !== null && taken === null && placeError === null);
  /** What Clone waits for that nothing on the form says yet. */
  let waits = $derived.by((): string | undefined => {
    if (made) return undefined;
    if (tab === 'list' && picked === null) return t('project.clone.pickRepo');
    if (tab === 'address' && address.trim() === '') return t('project.clone.typeAddress');
    if (folder === '') return t('project.clone.typeName');
    if (place === '') return t('project.new.choosePlace');
    if (taken) return t('project.clone.otherName');
    return undefined;
  });
  let phase = $derived(
    progress === null
      ? ''
      : progress.phase !== null && progress.percent !== null
        ? t('git.strip.percent', { phase: visibleText(progress.phase), percent: progress.percent })
        : visibleText(progress.phase ?? progress.line ?? t('git.dialog.cloning')),
  );

  /**
   * The folders the projects live in, and those picked since it opened, each once: the core's paths
   * of the projects are canonical, so one folder is written one way.
   */
  let places = $derived.by(() => {
    const all = [
      place,
      ...chosenPlaces,
      ...app.projects.filter((p) => !p.missing).map((p) => parentFolder(p.path)),
    ];
    const out: string[] = [];
    for (const path of all) if (path !== '' && !out.includes(path)) out.push(path);
    return out.sort((a, b) => a.localeCompare(b));
  });

  /** The host's own words of a profile that lists nothing, or null while it may. */
  let nothing = $derived.by((): 'noProfile' | 'noHosts' | 'gitOnly' | null => {
    if (shown === null && gitProfiles.listed) return 'noProfile';
    const hosts = model?.hosts;
    if (!hosts || model?.ready.length || model?.skipped({ kind: 'all' }).length) return null;
    return hosts.hosts.length === 0 ? 'noHosts' : 'gitOnly';
  });
  let label = $derived(visibleText(gitProfiles.view(profile)?.label ?? model?.hosts?.profile ?? ''));

  async function choose(): Promise<void> {
    const picked = await projects.pickPlace();
    if (picked) {
      place = picked;
      chosenPlaces = [picked, ...chosenPlaces];
      refused = null;
    }
  }

  function rename(next: string): void {
    edited = { for: repoName, name: next };
    refused = null;
  }

  async function clone(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!valid || !url || busy) return;
    failure = null;
    refused = null;
    let target = made;
    if (!target) {
      making = true;
      const result = await projects.create(place, folder, true);
      making = false;
      if ('error' in result) {
        refused = result.error;
        return;
      }
      target = result;
      made = target;
    }
    const run = new Progress();
    progress = run;
    const result = await gitOps.clone(target.project.id, url, run, profile);
    progress = null;
    if (result.kind === 'done') {
      git.cloned(target.project.id);
      made = null;
      projects.making = null;
      showProject(target.project.id);
      if (!target.known) projects.added = target.project.id;
    } else if (result.kind === 'failed' && result.failure.code !== 'cancelled') failure = result.failure;
  }

  async function cancel(): Promise<void> {
    if (progress) {
      void gitOps.cancel(progress);
      return;
    }
    if (making) return;
    const left = made;
    made = null;
    projects.making = null;
    if (left && !left.known) await projects.discard(left.project.id);
  }

  /** Settings at the profile, with the dialog that makes one or connects a host where that is what is missing. */
  async function settings(dialog: 'newGitProfile' | 'connectHost' | null): Promise<void> {
    const id = profile;
    await cancel();
    gitProfiles.openSettings(id, dialog);
  }
</script>

{#snippet empty(kind: 'noProfile' | 'noHosts' | 'gitOnly')}
  <div
    class="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-md border border-line px-7 py-6 text-center"
    data-clone-nothing={kind}
  >
    <div class="mb-1.5 flex gap-1.5" aria-hidden="true">
      {#each ['github', 'gitlab'] as const as host (host)}
        <span class="grid size-control-sm place-items-center rounded-sm bg-selected">
          <HostLogo kind={host} size={16} />
        </span>
      {/each}
    </div>
    <p class="font-semibold">{t(`project.clone.${kind}.title`, { profile: label })}</p>
    <p class="max-w-state text-row text-muted">{t(`project.clone.${kind}.text`, { profile: label })}</p>
    <div class="mt-2 flex flex-wrap justify-center gap-2.5">
      <Button
        variant="outline"
        icon={Settings}
        onclick={() => void settings(kind === 'noProfile' ? 'newGitProfile' : 'connectHost')}
        data-clone-settings
      >
        {t('project.clone.openSettings')}
      </Button>
      <Button variant="ghost" icon={Link} onclick={() => (tab = 'address')}>
        {t('project.clone.enterAddress')}
      </Button>
    </div>
  </div>
{/snippet}

<Dialog
  {open}
  title={t('project.clone.title')}
  description={t('project.clone.lead')}
  size="lg"
  steady
  {busy}
  onclose={() => void cancel()}
  data-clone-project
>
  <form bind:this={formEl} id={form} class="grid gap-stack" onsubmit={clone}>
    <div class="flex min-w-0 items-center gap-2.5" data-clone-head>
      <Segmented
        value={tab}
        label={t('project.clone.tabs')}
        items={[
          { value: 'list', label: t('project.clone.yours') },
          { value: 'address', label: t('project.clone.address') },
        ]}
        disabled={locked}
        onchange={(next) => (tab = next)}
        data-clone-tabs
      />
      <span class="min-w-2 flex-1"></span>
      {#if gitProfiles.profiles.length > 0}
        <span class="shrink-0 text-row text-muted">{t('project.clone.from')}</span>
        <div class="flex min-w-0" data-clone-profile>
          <IdentityPicker value={shown} onpick={(id) => (chosen = id)} disabled={locked} />
        </div>
      {/if}
    </div>

    {#if tab === 'list'}
      <div class="flex h-pane min-w-0 flex-col gap-2.5" inert={locked} data-clone-list>
        {#if nothing}
          {@render empty(nothing)}
        {:else}
          <Steady
            of={shownList}
            scale="row"
            class="flex min-h-0 flex-1 flex-col"
            inert={shownList.pending || undefined}
            data-clone-repos
          >
            {#snippet children({ model })}
              {#if !model}
                <LoadingState scale="row" />
              {:else if model.hostsFailed}
                <p
                  class="flex flex-1 items-center justify-center rounded-md border border-line px-7 text-center text-label text-error"
                >
                  {t('project.clone.hostsFailed', { profile: label, reason: visibleText(model.hostsFailed) })}
                </p>
              {:else}
                <RepoList
                  {model}
                  source={{ kind: 'all' }}
                  {text}
                  picked={picked?.key ?? null}
                  takenBy={() => null}
                  {now}
                  ontext={(next) => (text = next)}
                  onpick={(listed) => {
                    picked = listed;
                    refused = null;
                    failure = null;
                  }}
                  onsettings={() => void settings(null)}
                />
              {/if}
            {/snippet}
          </Steady>
        {/if}
      </div>
    {:else}
      <AddressField
        value={address}
        disabled={locked}
        onchange={(next) => {
          address = next;
          failure = null;
          refused = null;
        }}
      />
    {/if}

    <div class="grid grid-cols-[minmax(0,1fr)_196px] items-center gap-x-2.5 gap-y-1.5" data-clone-where>
      <span class="text-label font-medium text-muted" aria-hidden="true">{t('project.new.place')}</span>
      <label for="{uid}-name" class="text-label font-medium text-muted">{t('project.clone.name')}</label>
      <Select
        value={place || null}
        label={t('project.new.place')}
        items={places.map((path) => ({ value: path, label: visibleText(path), icon: Folder }))}
        placeholder={t('project.new.nowhere')}
        width="full"
        disabled={locked || projects.busy}
        add={{ label: t('project.clone.chooseFolder'), onselect: () => void choose() }}
        onchange={(next) => {
          place = next;
          refused = null;
        }}
        data-clone-place
      />
      <Input
        id="{uid}-name"
        bind:value={() => name, rename}
        mono
        maxlength={80}
        spellcheck={false}
        autocomplete="off"
        invalid={taken !== null || (folder !== '' && nameProblem !== null)}
        disabled={locked}
        aria-describedby="{uid}-where"
        data-clone-name
      />
      <div id="{uid}-where" class="col-span-2 min-w-0" aria-live="polite">
        {#if taken && into}
          <p class="flex min-w-0 flex-wrap items-center gap-x-1.5 text-label text-error" data-clone-taken>
            <CircleAlert size={14} class="shrink-0" />
            <span class="min-w-0">
              {t(taken.file ? 'project.clone.isFile' : 'project.clone.hasFiles', { path: visibleText(into) })}
            </span>
            {#if taken.free}
              {@const free = taken.free}
              <Pressable class="link rounded-xs" onclick={() => rename(free)} data-clone-free>
                {t('project.clone.useFree', { name: visibleText(free) })}
              </Pressable>
            {/if}
          </p>
        {:else if placeError}
          <p class="flex items-center gap-1.5 text-label text-error">
            <CircleAlert size={14} class="shrink-0" />{visibleText(placeError)}
          </p>
        {:else if folder !== '' && nameProblem !== null}
          <p class="text-label text-error">{nameProblem}</p>
        {:else if into}
          <p class="flex min-w-0 items-center gap-1 text-caption text-faint" data-clone-into>
            <CornerDownRight size={12} class="shrink-0" />
            <!-- As New folder says where it makes its folder: in words, whole in the tooltip. -->
            {#if there && 'kind' in there && there.kind === 'empty'}
              <CutText text={t('project.clone.intoEmpty', { path: visibleText(into) })} tip />
            {:else}
              <CutText text={t('project.new.makes', { path: visibleText(into) })} tip />
            {/if}
          </p>
        {/if}
      </div>
    </div>
  </form>
  {#if progress}
    <!-- A spinner says it runs; the bar how far, where Git says so (its row kept meanwhile). -->
    <div class="grid gap-2" role="status">
      <span class="flex min-w-0 items-center gap-2">
        <Spinner />
        <CutText text={phase} class="text-label text-muted" />
      </span>
      {#if progress.percent !== null}
        <ProgressBar value={progress.percent} width="full" label={phase} />
      {:else}
        <span class="h-meter" aria-hidden="true"></span>
      {/if}
    </div>
  {:else if refused}
    <p class="text-error" role="alert">{visibleText(refused)}</p>
  {:else if failure}
    <p class="text-error" role="alert">{visibleText(failureText(failure, null, null))}</p>
  {/if}
  {#snippet actions()}
    <Button
      variant="ghost"
      data-safe
      disabled={making || (progress !== null && (progress.id === null || progress.cancelled))}
      onclick={() => void cancel()}
    >
      {t('ui.cancel')}
    </Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      hint="Enter"
      {busy}
      why={waits}
      disabled={!valid}
      data-clone-do
    >
      {made ? t('ui.tryAgain') : t('git.dialog.cloneDo')}
    </Button>
  {/snippet}
</Dialog>
