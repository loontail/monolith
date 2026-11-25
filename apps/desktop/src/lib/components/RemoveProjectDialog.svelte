<script lang="ts">
  // Confirms "Remove from Monolith": only Monolith's record goes, never the folder.
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, projects } from '$lib/stores';

  const t = i18n.t;
  let project = $derived(projects.removing ? app.project(projects.removing) : undefined);
  let open = $derived(project !== undefined);

  async function confirm(): Promise<void> {
    const id = projects.removing;
    projects.removing = null;
    if (id) await projects.remove(id);
  }
</script>

<AlertDialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next) projects.removing = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('project.removeTitle', { name: project?.name ?? '' })}</AlertDialog.Title>
      <AlertDialog.Description>{t('project.removeBody')}</AlertDialog.Description>
    </AlertDialog.Header>
    {#if project}
      <p
        class="truncate rounded-sm border border-line bg-hover px-2.5 py-1.5 text-left font-mono text-caption text-muted select-text [direction:rtl]"
        title={project.path}
      >
        <bdi>{project.path}</bdi>
      </p>
    {/if}
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action variant="destructive" onclick={() => void confirm()}>
        {t('project.removeConfirm')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
