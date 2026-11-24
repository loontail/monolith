<script lang="ts">
  // The editor's banners (W3-14), most urgent first:
  // - a conflict: the disk changed (or the file went) under unsaved edits. Keep mine is a
  //   version-checked write, only on the click; Take disk replaces the buffer (undoable);
  //   Compare shows both side by side. Nothing writes by itself here.
  // - the read-only attribute stopped a save: Overwrite, on the click.
  // - a failed save, with Try again.
  // - why the file is read-only (view-only Claude config, a link, decode errors), or that
  //   it was deleted on disk.
  import AlertTriangle from '@lucide/svelte/icons/triangle-alert';
  import Info from '@lucide/svelte/icons/info';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import type { FileDoc } from '$lib/workspace/store.svelte';

  let {
    doc,
    buffer,
    oncompare,
    onkeepmine,
    ontakedisk,
    onclosetab,
  }: {
    doc: FileDoc;
    buffer: Buffer | null;
    oncompare: () => void;
    onkeepmine: () => void;
    ontakedisk: () => void;
    onclosetab: () => void;
  } = $props();
  const t = i18n.t;

  function reason(code: string): string {
    if (code === 'inUse') return t('editor.error.inUse');
    if (code === 'lossy') return t('editor.error.lossy', { encoding: doc.meta?.encoding ?? '' });
    if (code === 'denied') return t('editor.error.denied');
    if (code === 'notFound') return t('editor.error.notFound');
    return t('editor.error.other');
  }

  async function overwrite(): Promise<void> {
    if (!buffer) return;
    const outcome = await buffer.save({ overwriteReadOnly: true });
    if (outcome === 'saved') buffer.refreshAccess();
  }
</script>

{#snippet bar(kind: 'warn' | 'info', text: string)}
  <div
    class={cn(
      'flex min-h-9 shrink-0 items-center gap-2 border-b border-border px-4 py-1 text-[12.5px] text-body',
      kind === 'warn' && 'bg-[rgb(245_165_36/0.08)]',
    )}
    role={kind === 'warn' ? 'alert' : 'status'}
    data-editor-banner={kind}
  >
    {#if kind === 'warn'}
      <AlertTriangle class="size-3.5 shrink-0 text-[var(--state-attention)]" />
    {:else}
      <Info class="size-3.5 shrink-0 text-faint" />
    {/if}
    <span class="min-w-0 flex-1">{text}</span>
    {@render actions()}
  </div>
{/snippet}

{#snippet actions()}
  {#if doc.conflict === 'changed'}
    <Button size="sm" variant="secondary" title={t('editor.keepMineHint')} onclick={onkeepmine}>
      {t('editor.keepMine')}
    </Button>
    <Button size="sm" variant="ghost" title={t('editor.takeDiskHint')} onclick={ontakedisk}>
      {t('editor.takeDisk')}
    </Button>
    <Button size="sm" variant="ghost" aria-pressed={doc.comparing} onclick={oncompare}>
      {doc.comparing ? t('editor.compareDone') : t('editor.compare')}
    </Button>
  {:else if doc.conflict === 'deleted'}
    <Button size="sm" variant="secondary" onclick={onkeepmine}>{t('editor.saveAgain')}</Button>
    <Button size="sm" variant="ghost" onclick={onclosetab}>{t('editor.closeTab')}</Button>
  {:else if doc.askOverwrite}
    <Button size="sm" variant="secondary" onclick={() => void overwrite()}>{t('editor.overwrite')}</Button>
    <Button size="sm" variant="ghost" onclick={() => (doc.askOverwrite = false)}>
      {t('editor.dismiss')}
    </Button>
  {:else if doc.saveError}
    <Button size="sm" variant="secondary" onclick={() => void buffer?.save()}>{t('editor.retry')}</Button>
  {/if}
{/snippet}

{#if doc.conflict === 'changed'}
  {@render bar('warn', t('editor.conflict'))}
{:else if doc.conflict === 'deleted'}
  {@render bar('warn', t('editor.conflictDeleted'))}
{:else if doc.askOverwrite}
  {@render bar('warn', t('editor.readOnlyAttr'))}
{:else if doc.saveError}
  {@render bar('warn', t('editor.saveFailed', { reason: reason(doc.saveError) }))}
{:else if doc.lossy}
  {@render bar('info', t('editor.lossy', { encoding: doc.meta?.encoding ?? '' }))}
{:else if doc.access === 'viewOnly'}
  {@render bar('info', t('editor.viewOnly'))}
{:else if doc.access === 'linked'}
  {@render bar('info', t('editor.linked'))}
{:else if doc.access === 'readOnlyRoot' || doc.root?.readOnly}
  {@render bar('info', t('editor.rootReadOnly'))}
{:else if doc.deleted}
  {@render bar('info', t('editor.deleted'))}
{/if}
