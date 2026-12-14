<script lang="ts">
  // New folder… of the project switcher: a name, and the folder it goes in (beside the project the
  // side bar shows, or one picked in the system's folder picker). Create makes the folder, adds it
  // as a project, shows it, and its card follows; a name that is taken, or a folder the core refuses,
  // is said under the name and nothing is made.
  import { Button, Dialog, Field, FolderField, Input } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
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
  /** The core's words of a refusal stand after the dialog's own, as the other refusals do. */
  let problem = $derived(
    failed !== null ? t('project.new.notCreated', { reason: failed }) : folderNameProblem(typed, t),
  );
  let ready = $derived(typed !== '' && place !== '' && folderNameProblem(typed, t) === null);
  /** What Create waits for, where the name has no problem to say instead. */
  let waits = $derived(
    typed === '' ? t('project.new.typeName') : place === '' ? t('project.new.choosePlace') : undefined,
  );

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

<Dialog
  {open}
  title={t('project.new.title')}
  description={t('project.new.lead')}
  steady
  {busy}
  onclose={close}
  data-new-folder
>
  <form id={form} class="grid gap-stack" onsubmit={create}>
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
    <FolderField
      label={t('project.new.place')}
      path={place ? visibleText(place) : ''}
      empty={t('project.new.nowhere')}
      choose={t('project.new.choose')}
      hint={place && typed && problem === null
        ? t('project.new.makes', { path: visibleText(inFolder(place, typed)) })
        : undefined}
      disabled={busy || projects.busy}
      onchoose={() => void choose()}
      data-new-folder-place
    />
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={busy} onclick={close}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" {busy} why={waits} disabled={!ready} hint="Enter">
      {t('project.new.create')}
    </Button>
  {/snippet}
</Dialog>
