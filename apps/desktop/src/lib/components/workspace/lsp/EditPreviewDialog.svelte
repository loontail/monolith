<script lang="ts">
  // The preview of a language server's edit (W4-10: rename, code actions, a solicited
  // applyEdit): every file and changed line, before and after. Only Apply (the user's click)
  // writes; Cancel, Esc and closing write nothing.
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { PREVIEW_ROWS } from '$lib/workspace/lsp/edits';
  import { lspUi } from '$lib/workspace/lsp/ui.svelte';

  const t = i18n.t;
  let pending = $derived(lspUi.preview);
  let plan = $derived(pending?.plan ?? null);
  let open = $derived(pending !== null);
</script>

<Dialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next) lspUi.answer(false);
  }}
>
  <Dialog.Content class="sm:max-w-[720px]" data-lsp-preview>
    {#if plan}
      <Dialog.Header>
        <Dialog.Title>{t('intel.preview.title', { label: plan.label })}</Dialog.Title>
        <Dialog.Description>
          {plan.files.length === 1
            ? t('intel.preview.summaryOne', { edits: plan.count })
            : t('intel.preview.summary', { edits: plan.count, files: plan.files.length })}
        </Dialog.Description>
      </Dialog.Header>
      <div class="max-h-[50vh] overflow-auto rounded-md border border-border" data-lsp-preview-files>
        {#each plan.files as file (file.uri)}
          <div class="border-b border-border last:border-b-0">
            <div class="flex items-center gap-2 bg-muted/40 px-3 py-1 text-[12px]">
              <span class="truncate font-medium text-foreground">{file.resolved.display}</span>
              {#if file.source.kind === 'buffer'}
                <span class="rounded px-1 text-[11px] text-faint ring-1 ring-border">
                  {t('intel.preview.open')}
                </span>
              {/if}
              <span class="ml-auto text-faint tabular-nums">{file.edits.length}</span>
            </div>
            <table class="w-full font-mono text-[11.5px]">
              <tbody>
                {#each file.preview as row (row.line)}
                  <tr class="align-top">
                    <td class="w-12 pr-2 text-right text-faint tabular-nums select-none">{row.line}</td>
                    <td class="py-0.5 pr-3">
                      <div
                        class="break-all whitespace-pre-wrap text-[var(--diff-del-fg,var(--muted-foreground))] line-through decoration-1 opacity-70"
                      >
                        {row.before}
                      </div>
                      <div class="break-all whitespace-pre-wrap text-body">{row.after}</div>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
            {#if file.edits.length > file.preview.length && file.preview.length >= PREVIEW_ROWS}
              <p class="px-3 pb-1 text-[11.5px] text-faint">
                {t('intel.preview.more', { count: file.edits.length - file.preview.length })}
              </p>
            {/if}
          </div>
        {/each}
      </div>
      <p class="text-[12px] text-muted-foreground">{t('intel.preview.note')}</p>
      <Dialog.Footer>
        <Button variant="ghost" onclick={() => lspUi.answer(false)}>{t('intel.preview.cancel')}</Button>
        <Button onclick={(e) => lspUi.answer(true, e)} data-lsp-apply>{t('intel.preview.apply')}</Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
