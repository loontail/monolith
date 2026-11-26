<script lang="ts">
  // "Install basedpyright for Python" (accounts-settings.md 2.8): what it brings and where from, before
  // anything is requested. A click on Install is the consent to run it too.
  import { Button, CardList, Dialog, KeyValueRow } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sizeLabel } from '$lib/lsp/languages';
  import { lsp } from '$lib/stores';
  import { broughtWith } from '$lib/workspace/lsp/rows';

  let { language, onclose }: { language: string | null; onclose: () => void } = $props();

  const t = i18n.t;
  let view = $derived(language === null ? null : lsp.language(language));
  let offer = $derived(view?.offer);

  function joined(names: readonly string[]): string {
    if (names.length < 2) return names[0] ?? '';
    return t('settings.editor.dialog.and', {
      list: names.slice(0, -1).join(', '),
      last: names[names.length - 1] ?? '',
    });
  }

  let title = $derived(
    view && lsp.overview
      ? t('settings.editor.dialog.title', {
          name: view.name,
          languages: joined(broughtWith(lsp.overview, view.id)),
        })
      : '',
  );

  function install(event: MouseEvent): void {
    if (language !== null) void lsp.install(language, event);
    onclose();
  }
</script>

<Dialog open={view !== null} {title} size="sm" initialFocus="primary" {onclose} data-install-dialog>
  {#if offer && view}
    <CardList density="settings">
      <KeyValueRow name={t('settings.editor.dialog.version')} value={offer.version} />
      <KeyValueRow name={t('settings.editor.dialog.license')} value={offer.licence} />
      {#if offer.size > 0}
        <KeyValueRow name={t('settings.editor.dialog.size')} value={sizeLabel(offer.size)} />
      {/if}
      <KeyValueRow name={t('settings.editor.dialog.source')} value={offer.source} />
      {#if offer.node !== null}
        <KeyValueRow
          name={t('settings.editor.dialog.with')}
          value={t('settings.editor.dialog.node', { version: offer.node })}
        />
      {/if}
      {#if offer.command !== null}
        <KeyValueRow name={t('settings.editor.dialog.command')} value={offer.command} mono />
      {/if}
    </CardList>
    {#if offer.offList.length > 0}
      <p class="text-muted" data-install-off-list>
        {t('settings.editor.dialog.offList', { licenses: joined(offer.offList), name: view.name })}
      </p>
    {/if}
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button variant="primary" onclick={install}>{t('settings.editor.install')}</Button>
  {/snippet}
</Dialog>
