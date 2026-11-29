<script lang="ts">
  // Old office formats (DOC, PPT, RTF): not parsed here. The user's LibreOffice shows their pages on
  // the click of Show pages; without it, Explorer.
  import { onDestroy } from 'svelte';
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { reveal } from '$lib/workspace/external';
  import { OfficePages } from './officePages.svelte';
  import PdfViewer from './PdfViewer.svelte';
  import type { ViewerProps } from './types';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  const t = i18n.t;
  const office = new OfficePages(() => props);

  let action = $derived(
    office.installed
      ? { label: t('viewer.bar.showPages'), busy: office.working, onclick: () => void office.convert() }
      : { label: t('file.do.reveal'), onclick: () => void reveal(props.root, props.target.path) },
  );
  let text = $derived(
    office.errorKey
      ? t(office.errorKey)
      : office.working
        ? t('preview.office.working')
        : t('preview.office.old'),
  );

  onDestroy(() => office.destroy());
</script>

<div class="flex h-full min-h-0 flex-col" data-office-viewer>
  {#if office.pages}
    {@const pdf = office.pages}
    <div class="min-h-0 flex-1">
      <PdfViewer
        root={pdf.root}
        target={pdf.target}
        stat={pdf.stat}
        viewer="pdf"
        visible={props.visible}
        owner={targetId('file', props.target)}
        onfacts={props.onfacts}
      />
    </div>
    <ViewerNote notes={[{ id: 'pages', text: t('preview.office.pages') }]} />
  {:else}
    <EmptyState scale="page" {text} actions={office.installed === null ? [] : [action]} data-office-pages />
  {/if}
</div>
