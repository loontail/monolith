<script lang="ts">
  // The preview of a language server's edit (rename, code actions, a solicited applyEdit):
  // every file and changed line, before and after. Only Apply (the user's click) writes; Cancel, Esc
  // and closing write nothing.
  import { Button, CutText, Dialog, DiffRows, type DiffLine } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { PREVIEW_ROWS, type PlannedFile } from '$lib/workspace/lsp/edits';
  import { lspUi } from '$lib/workspace/lsp/ui.svelte';

  const t = i18n.t;
  let pending = $derived(lspUi.preview);
  let plan = $derived(pending?.plan ?? null);

  /** A changed line as it was and as it will be. */
  function rows(file: PlannedFile): DiffLine[] {
    const out: DiffLine[] = [];
    for (const row of file.preview) {
      out.push({ kind: 'del', old: row.line, new: null, text: row.before });
      out.push({ kind: 'add', old: null, new: row.line, text: row.after });
    }
    const more = file.edits.length - file.preview.length;
    if (more > 0 && file.preview.length >= PREVIEW_ROWS)
      out.push({
        kind: 'note',
        text: more === 1 ? t('intel.preview.moreOne') : t('intel.preview.more', { count: more }),
      });
    return out;
  }

  /** How much changes where, in words that fit one change too. */
  function summary(count: number, files: number): string {
    if (files > 1) return t('intel.preview.summary', { edits: count, files });
    return count === 1
      ? t('intel.preview.summaryOneChange')
      : t('intel.preview.summaryOne', { edits: count });
  }
</script>

<Dialog
  open={pending !== null}
  title={plan ? t('intel.preview.title', { label: plan.label }) : ''}
  description={plan ? summary(plan.count, plan.files.length) : undefined}
  size="xl"
  onclose={() => lspUi.answer(false)}
  data-lsp-preview
>
  {#if plan}
    <div class="flex max-h-[50vh] min-h-0 flex-col gap-3 overflow-y-auto" data-lsp-preview-files>
      {#each plan.files as file (file.uri)}
        <section class="flex min-w-0 flex-col gap-1.5">
          <p class="flex min-w-0 items-baseline gap-2 text-label">
            <CutText text={file.resolved.display} at="start" tip class="font-semibold" />
            {#if file.source.kind === 'buffer'}<span class="shrink-0 text-faint">
                {t('intel.preview.open')}
              </span>{/if}
          </p>
          <DiffRows rows={rows(file)} label={file.resolved.display} gutter="both" />
        </section>
      {/each}
    </div>
    <p class="text-label text-muted">{t('intel.preview.note')}</p>
  {/if}
  {#snippet actions()}
    <Button variant="ghost" onclick={() => lspUi.answer(false)} data-safe>{t('common.cancel')}</Button>
    <Button variant="primary" onclick={(e) => lspUi.answer(true, e)} data-lsp-apply>
      {t('intel.preview.apply')}
    </Button>
  {/snippet}
</Dialog>
