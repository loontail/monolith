<script lang="ts">
  // "Save your changes?" (files-editor.md 2.13): a file's tab with edits that could not save by
  // themselves (a conflict, an agent writes it, a read-only file, a failed save) is closing. Nothing
  // is written without the click.
  import { Button, Dialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';
  import { files } from '$lib/workspace/files';

  const t = i18n.t;
  let prompt = $derived(files.prompt);
  let docs = $derived(prompt?.docs ?? []);
  let conflicts = $derived(docs.some((d) => d.conflict));
</script>

<Dialog
  open={prompt !== null}
  title={t('file.unsaved.title')}
  kind="alert"
  initialFocus="primary"
  onclose={() => void files.answer('cancel')}
  data-unsaved
>
  {#if docs.length === 1}
    <p>{t('file.unsaved.one', { name: plainTitle(docs[0]?.name ?? '') })}</p>
  {:else}
    <p>{t('file.unsaved.many')}</p>
    <ul class="list-disc pl-5">
      {#each docs as doc (doc.key)}<li class="wrap-anywhere">{plainTitle(doc.name)}</li>{/each}
    </ul>
  {/if}
  {#if conflicts}<p class="text-muted">{t('file.unsaved.conflict')}</p>{/if}
  {#snippet actions()}
    <Button variant="ghost" onclick={() => void files.answer('discard')}>{t('file.unsaved.discard')}</Button>
    <Button variant="ghost" onclick={() => void files.answer('cancel')} data-safe>
      {t('common.cancel')}
    </Button>
    <Button variant="primary" onclick={() => void files.answer('save')}>{t('file.unsaved.save')}</Button>
  {/snippet}
</Dialog>
