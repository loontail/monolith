<script lang="ts">
  // A download the user let in (docs/design/redesign/browser.md 2.6): while it is saved, its share as a
  // hairline and Cancel; when it is saved, where it went and the way to it; when it was not, that. The
  // file's name is the page's word. It shows in whichever browser tab is on screen.
  import { downloadShare, sizeDone, sizeText, type DownloadInfo } from '$lib/browser/model';
  import { Button, QuestionStrip, Strip } from '$lib/components/ui';
  import { ArrowDownToLine, Check, CircleX } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';

  let { download }: { download: DownloadInfo } = $props();
  const t = i18n.t;

  /** The last part of the folder downloads go to: "Downloads". */
  let folder = $derived((browser.status?.downloadsFolder ?? '').split(/[\\/]/u).filter(Boolean).at(-1) ?? '');
  let received = $derived(download.received ?? 0);
</script>

{#if download.state === 'running'}
  <QuestionStrip icon={ArrowDownToLine} progress={downloadShare(download)} data-browser-download="running">
    <span>
      <span class="font-semibold select-text" data-page-words>{download.fileName}</span>
      <span class="text-muted tabular-nums">
        {download.total
          ? t('browser.download.saving', {
              done: sizeDone(received, download.total),
              total: sizeText(download.total),
            })
          : sizeText(received)}
      </span>
    </span>
    {#snippet actions()}
      <Button
        size="strip"
        variant="ghost"
        aria-label={t('browser.download.cancelOf', { name: download.fileName })}
        onclick={() => void browser.cancelDownload(download.id)}
      >
        {t('browser.download.cancel')}
      </Button>
    {/snippet}
  </QuestionStrip>
{:else if download.state === 'done'}
  <Strip
    icon={Check}
    tone="ok"
    onclose={() => browser.dismissDownload(download.id)}
    closeLabel={t('browser.download.close', { name: download.fileName })}
    data-browser-download="done"
  >
    <span>
      <span class="font-semibold select-text" data-page-words>{download.fileName}</span>
      {#if folder}<span class="text-muted">{t('browser.download.saved', { folder })}</span>{/if}
    </span>
    {#snippet actions()}
      <Button
        size="strip"
        aria-label={t('browser.download.showOf', { name: download.fileName })}
        onclick={() => void browser.showDownload(download.id)}
        data-download-show
      >
        {t('browser.download.show')}
      </Button>
    {/snippet}
  </Strip>
{:else}
  <Strip
    icon={CircleX}
    tone="error"
    onclose={() => browser.dismissDownload(download.id)}
    closeLabel={t('browser.download.close', { name: download.fileName })}
    data-browser-download="failed"
  >
    <span>
      <span class="font-semibold select-text" data-page-words>{download.fileName}</span>
      {t('browser.download.failed')}
    </span>
  </Strip>
{/if}
