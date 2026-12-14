<script lang="ts">
  // "Save your changes?": a file's tab with edits that could not save by
  // themselves (a conflict, an agent writes it, a read-only file, a failed save) is closing. Nothing
  // is written without the click.
  import { Button, CardList, Dialog } from '@monolith/design-system';
  import { FileTypeIcon } from '@monolith/design-system/icons';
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
  description={docs.length === 1
    ? t('file.unsaved.one', { name: plainTitle(docs[0]?.name ?? '') })
    : t('file.unsaved.many')}
  size="sm"
  kind="alert"
  initialFocus="primary"
  onclose={() => void files.answer('cancel')}
  data-unsaved
>
  <!-- One block: with nothing in it the body is empty, and takes no room. -->
  {#if docs.length > 1 || conflicts}
    <div class="grid gap-3.5">
      {#if docs.length > 1}
        <CardList>
          {#each docs as doc (doc.key)}
            <div class="flex min-h-row-card min-w-0 items-center gap-icon px-3 py-1.5 text-row">
              <FileTypeIcon name={doc.name} />
              <span class="min-w-0 flex-1 wrap-anywhere">{plainTitle(doc.name)}</span>
            </div>
          {/each}
        </CardList>
      {/if}
      {#if conflicts}<p class="text-muted">{t('file.unsaved.conflict')}</p>{/if}
    </div>
  {/if}
  {#snippet actions()}
    <Button variant="ghost" onclick={() => void files.answer('cancel')} data-safe>
      {t('common.cancel')}
    </Button>
    <Button variant="quiet" onclick={() => void files.answer('discard')}>{t('file.unsaved.discard')}</Button>
    <Button variant="primary" hint="Enter" onclick={() => void files.answer('save')}>
      {t('file.unsaved.save')}
    </Button>
  {/snippet}
</Dialog>
