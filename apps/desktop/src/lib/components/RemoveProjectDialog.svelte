<script lang="ts">
  // Confirms "Remove from Dardanus": only Dardanus's record goes, never the folder.
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, projects, ui } from '$lib/stores';

  const t = i18n.t;
  let project = $derived(ui.removing ? app.project(ui.removing) : undefined);
  let open = $derived(project !== undefined);

  async function confirm(): Promise<void> {
    const id = ui.removing;
    ui.removing = null;
    if (id) await projects.remove(id);
  }
</script>

<AlertDialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next) ui.removing = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('project.removeTitle', { name: project?.name ?? '' })}</AlertDialog.Title>
      <AlertDialog.Description>{t('project.removeBody')}</AlertDialog.Description>
    </AlertDialog.Header>
    {#if project}
      <p
        class="truncate rounded-md border border-border bg-hover px-2.5 py-1.5 text-left font-mono text-[12px] text-muted-foreground select-text [direction:rtl]"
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
