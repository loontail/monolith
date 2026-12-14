<script lang="ts">
  // A project's icon and colour from the side bar's menu (Change icon…): the icon editor the pencil of
  // its page in Settings opens, as a part of a dialog. Done keeps the look, Cancel and Escape leave
  // it; Reset goes back to the letters of its name and the colour of its folder. Nothing is written
  // into the project's folder.
  import { Dialog, IconEditor } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { projectEditor } from '$lib/projects/editor';
  import { app, projectMeta } from '$lib/stores';

  const t = i18n.t;

  let project = $derived(projectMeta.editing ? app.project(projectMeta.editing.id) : undefined);

  function close(): void {
    projectMeta.editing = null;
  }
</script>

<Dialog
  open={project !== undefined}
  title={t('project.look.title')}
  size="icon"
  steady
  onclose={close}
  data-project-look
>
  {#if project}
    {@const editor = projectEditor(project, app.projects, projectMeta)}
    <!-- In the middle: the glass draws the panel's rim without a border, so its room is 2 px wider
         than the editor. -->
    <div class="flex justify-center">
      {#key project.id}
        <IconEditor
          {...editor}
          flat
          onsave={async (look) => {
            const wrong = await editor.onsave(look);
            if (!wrong) close();
            return wrong;
          }}
          oncancel={close}
        />
      {/key}
    </div>
  {/if}
</Dialog>
