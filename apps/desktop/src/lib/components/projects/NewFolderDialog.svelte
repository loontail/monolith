<script lang="ts">
  // New folder… of the project switcher: a name, and the folder it goes in (beside the project the
  // side bar shows, or one picked in the system's folder picker). Create makes the folder, adds it
  // as a project, shows it, and its card follows; a name that is taken, or a folder the core refuses,
  // is said under the name and nothing is made.
  import { Button, Dialog, Field, Input, MonoText } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { folderNameProblem, inFolder, parentFolder } from '$lib/projects/name';
  import { app, projects } from '$lib/stores';
  import { showProject } from '../shell/actions';

  const t = i18n.t;
  const form = $props.id();

  let open = $derived(projects.making?.kind === 'folder');
  let name = $state('');
  let place = $state('');
  let failed = $state<string | null>(null);
  let busy = $state(false);

  // Each opening starts beside the project it was opened from.
  let opened = false;
  $effect.pre(() => {
    if (open === opened) return;
    opened = open;
    if (!open) return;
    const near = app.project(projects.making?.near ?? '');
    name = '';
    failed = null;
    place = near ? parentFolder(near.path) : app.projects[0] ? parentFolder(app.projects[0].path) : '';
  });

  let typed = $derived(name.trim());
  let problem = $derived(failed ?? folderNameProblem(typed, t));
  let ready = $derived(typed !== '' && place !== '' && folderNameProblem(typed, t) === null);

  async function choose(): Promise<void> {
    const picked = await projects.pickPlace();
    if (picked) {
      place = picked;
      failed = null;
    }
  }

  function close(): void {
    if (!busy) projects.making = null;
  }

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!ready || busy) return;
    busy = true;
    try {
      const made = await projects.create(place, typed);
      if ('error' in made) {
        failed = made.error;
        return;
      }
      projects.making = null;
      showProject(made.project.id);
      projects.added = made.project.id;
    } finally {
      busy = false;
    }
  }
</script>

<Dialog {open} title={t('project.new.title')} size="sm" steady {busy} onclose={close} data-new-folder>
  <form id={form} class="grid gap-4" onsubmit={create}>
    <Field label={t('project.new.name')} error={problem}>
      {#snippet children({ id, describedby, invalid })}
        <Input
          {id}
          bind:value={() => name, (text) => ((name = text), (failed = null))}
          aria-describedby={describedby}
          {invalid}
          maxlength={80}
          spellcheck={false}
          autocomplete="off"
          data-new-folder-name
        />
      {/snippet}
    </Field>
    <div class="grid gap-1.5">
      <span class="text-label text-muted">{t('project.new.place')}</span>
      <div class="flex min-w-0 items-center gap-2">
        {#if place}
          <MonoText text={visibleText(place)} path class="flex-1" data-new-folder-place />
        {:else}
          <span class="min-w-0 flex-1 truncate text-faint">{t('project.new.nowhere')}</span>
        {/if}
        <Button variant="outline" size="sm" disabled={busy || projects.busy} onclick={() => void choose()}>
          {t('project.new.choose')}
        </Button>
      </div>
      {#if place && typed && folderNameProblem(typed, t) === null}
        <p class="truncate text-label text-faint" data-new-folder-path>
          {t('project.new.makes', { path: visibleText(inFolder(place, typed)) })}
        </p>
      {/if}
    </div>
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={busy} onclick={close}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" {busy} disabled={!ready}>{t('project.new.create')}</Button>
  {/snippet}
</Dialog>
