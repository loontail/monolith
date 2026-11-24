<script lang="ts">
  // "Save your changes?" (W3-14): a file tab with unsaved edits that could not save by
  // itself (a conflict, an agent writing it, a read-only file, a failed save) is closing.
  // Save, Don't save (close without writing) or Cancel (keep the tab). Nothing writes
  // without the click.
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { files } from '$lib/workspace/files';

  const t = i18n.t;
  let prompt = $derived(files.prompt);
  let open = $derived(prompt !== null);
  let conflicts = $derived(prompt?.docs.some((d) => d.conflict) ?? false);
</script>

<AlertDialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next && files.prompt) void files.answer('cancel');
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('editor.unsavedTitle')}</AlertDialog.Title>
      <AlertDialog.Description>
        {#if prompt && prompt.docs.length === 1}
          {t('editor.unsavedOne', { name: prompt.docs[0]?.name ?? '' })}
        {:else if prompt}
          {t('editor.unsavedMany', { count: prompt.docs.length })}
        {/if}
        {#if conflicts}
          <span class="mt-2 block">{t('editor.unsavedConflict')}</span>
        {/if}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel onclick={() => void files.answer('cancel')}>
        {t('common.cancel')}
      </AlertDialog.Cancel>
      <AlertDialog.Action variant="destructive" onclick={() => void files.answer('discard')}>
        {t('editor.unsavedDiscard')}
      </AlertDialog.Action>
      <AlertDialog.Action onclick={() => void files.answer('save')}>
        {t('editor.unsavedSave')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
