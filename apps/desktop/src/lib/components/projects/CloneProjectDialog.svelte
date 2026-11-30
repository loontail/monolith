<script lang="ts">
  // Clone a repository… of the project switcher: an address, the folder its clone goes in (beside the
  // project the side bar shows, or one picked in the system's folder picker) and the Git profile it
  // is made as: the one the core gives a clone of the address beside that project, until the user
  // picks another. Clone makes the folder named as the repository, adds it as a project and clones into
  // it, as the Git tab's "Clone into this folder" does an empty folder; then the project shows and
  // its card follows. A clone that failed can be tried again into the same folder; Cancel then takes
  // the project back out of Monolith and the core deletes the folder it made, while it is empty.
  import { Button, Dialog, MonoText, ProgressBar } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitOps } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitFailure } from '$lib/git/api';
  import { addressProblem, cloneName } from '$lib/git/names';
  import { Progress } from '$lib/git/ops.svelte';
  import { failureText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { folderNameProblem, inFolder, parentFolder } from '$lib/projects/name';
  import { app, projects } from '$lib/stores';
  import IdentityPicker from '../git-profiles/IdentityPicker.svelte';
  import AddressField from '../git/dialogs/AddressField.svelte';
  import { showProject } from '../shell/actions';

  const t = i18n.t;
  const form = $props.id();

  let open = $derived(projects.making?.kind === 'clone');
  let address = $state('');
  let place = $state('');
  /** The project it was opened beside: the core's answer of a profile is asked for a clone there. */
  let near = $state<string | null>(null);
  /** The user's pick of a Git profile; null: none picked. */
  let chosen = $state<string | null>(null);
  /** The profile the core gives a clone of `url`; the last answer stays while the next is asked. */
  let given = $state.raw<{ url: string; id: string | null } | null>(null);
  /** The project made for the clone, while the clone is not done. */
  let made = $state.raw<ProjectItem | null>(null);
  let progress = $state.raw<Progress | null>(null);
  let failure = $state.raw<GitFailure | null>(null);
  /** Why the folder could not be made. */
  let refused = $state<string | null>(null);
  let making = $state(false);

  void gitProfiles.ensure();

  // Each opening starts afresh, beside the project it was opened from.
  let opened = false;
  $effect.pre(() => {
    if (open === opened) return;
    opened = open;
    if (!open) return;
    const beside = app.project(projects.making?.near ?? '') ?? app.projects[0];
    near = beside?.id ?? null;
    address = '';
    chosen = null;
    given = null;
    made = null;
    failure = null;
    refused = null;
    place = beside ? parentFolder(beside.path) : '';
  });

  $effect(() => {
    const url = address.trim();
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
  /** What the profile button shows: the pick, else the core's answer; undefined until it has one. */
  let shown = $derived(
    gitProfiles.view(chosen)?.id ?? (given ? (gitProfiles.view(given.id)?.id ?? null) : undefined),
  );
  /** What the clone is made as: an answer for another address is the core's to give again. */
  let profile = $derived(
    gitProfiles.view(chosen)?.id ?? (given?.url === address.trim() ? (shown ?? null) : null),
  );

  let name = $derived(cloneName(address));
  let valid = $derived(
    address.trim() !== '' && addressProblem(address) === null && name !== '' && !folderNameProblem(name, t),
  );
  let into = $derived(made ? made.path : place && valid ? inFolder(place, name) : null);
  let busy = $derived(making || progress !== null);
  let phase = $derived(
    progress === null
      ? ''
      : progress.phase !== null && progress.percent !== null
        ? t('git.strip.percent', { phase: visibleText(progress.phase), percent: progress.percent })
        : visibleText(progress.phase ?? progress.line ?? t('git.dialog.cloning')),
  );

  async function choose(): Promise<void> {
    const picked = await projects.pickPlace();
    if (picked) {
      place = picked;
      refused = null;
    }
  }

  async function clone(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!valid || !place || busy) return;
    failure = null;
    refused = null;
    let project = made;
    if (!project) {
      making = true;
      const result = await projects.create(place, name);
      making = false;
      if ('error' in result) {
        refused = result.error;
        return;
      }
      project = result.project;
      made = project;
    }
    const run = new Progress();
    progress = run;
    const result = await gitOps.clone(project.id, address.trim(), run, profile);
    progress = null;
    if (result.kind === 'done') {
      git.cloned(project.id);
      made = null;
      projects.making = null;
      showProject(project.id);
      projects.added = project.id;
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
    if (left) await projects.discard(left.id);
  }
</script>

<Dialog
  {open}
  title={t('project.clone.title')}
  steady
  {busy}
  onclose={() => void cancel()}
  data-clone-project
>
  <form id={form} class="grid gap-4" onsubmit={clone}>
    <AddressField
      value={address}
      disabled={busy || made !== null}
      onchange={(text) => {
        address = text;
        failure = null;
        refused = null;
      }}
    />
    <div class="grid gap-1.5">
      <span class="text-label text-muted">{t('project.new.place')}</span>
      <div class="flex min-w-0 items-center gap-2">
        {#if place}
          <MonoText text={visibleText(place)} path class="flex-1" data-clone-place />
        {:else}
          <span class="min-w-0 flex-1 truncate text-faint">{t('project.new.nowhere')}</span>
        {/if}
        <Button
          variant="outline"
          size="sm"
          disabled={busy || made !== null || projects.busy}
          onclick={() => void choose()}
        >
          {t('project.new.choose')}
        </Button>
      </div>
      {#if into}
        <p class="truncate text-label text-faint" data-clone-into>
          {t('project.clone.into', { path: visibleText(into) })}
        </p>
      {/if}
    </div>
  </form>
  {#if gitProfiles.profiles.length > 0}
    <!-- The ring stands in the column of the address: the chip's border and padding go out to the left. -->
    <div class="-ml-[9px] flex min-w-0" data-clone-profile>
      <IdentityPicker value={shown} onpick={(id) => (chosen = id)} disabled={busy} />
    </div>
  {/if}
  {#if progress}
    <div class="grid gap-2" role="status">
      <p class="truncate text-label text-muted">{phase}</p>
      <ProgressBar value={progress.percent ?? 0} width="full" label={phase} />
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
    <Button type="submit" {form} variant="primary" hint="Enter" {busy} disabled={!valid || !place}>
      {made ? t('ui.tryAgain') : t('git.dialog.cloneDo')}
    </Button>
  {/snippet}
</Dialog>
