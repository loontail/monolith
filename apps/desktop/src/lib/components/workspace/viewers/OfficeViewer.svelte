<script lang="ts">
  // Old office formats (DOC, PPT, RTF; W5-05; ide-program §2.6): not parsed here. The user's
  // LibreOffice shows their pages on a click, or their own app opens them.
  import type { FsStat, RootInfo } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId, type TabTarget } from '$lib/layout/tabs';
  import OfficePages from './OfficePages.svelte';
  import PdfViewer from './PdfViewer.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  const t = i18n.t;
  let pdf = $state.raw<{ root: RootInfo; target: TabTarget; stat: FsStat } | null>(null);
</script>

<div class="flex h-full min-h-0 flex-col" data-office-viewer>
  <div class={['flex min-h-9 shrink-0 items-center gap-3 border-b border-border px-4 py-1', pdf && 'hidden']}>
    <OfficePages {props} onpages={(p) => (pdf = p)} />
  </div>
  <div class="min-h-0 flex-1">
    {#if pdf}
      <PdfViewer
        root={pdf.root}
        target={pdf.target}
        stat={pdf.stat}
        viewer="pdf"
        visible={props.visible}
        owner={targetId('preview', props.target)}
      />
    {:else}
      <PreviewProblem {...props} message={t('preview.office.old')} />
    {/if}
  </div>
</div>
