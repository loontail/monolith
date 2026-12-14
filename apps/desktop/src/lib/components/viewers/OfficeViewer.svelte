<script lang="ts">
  // Old office formats (DOC, PPT, RTF): not parsed here. The user's LibreOffice shows their pages on
  // the click of Show pages; without it, or where it could not, Show in Explorer.
  import { onDestroy } from 'svelte';
  import { EmptyState } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import CannotShow from './CannotShow.svelte';
  import { OfficePages } from './officePages.svelte';
  import PdfViewer from './PdfViewer.svelte';
  import type { ViewerProps } from './types';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  const t = i18n.t;
  const office = new OfficePages(() => props);

  /** LibreOffice's pages, which Monolith shows; Show pages again after a failure. */
  let pages = $derived(
    office.installed
      ? { label: t('viewer.bar.showPages'), busy: office.working, onclick: () => void office.convert() }
      : null,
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
        original={{ root: props.root, path: props.target.path }}
        onfacts={props.onfacts}
      />
    </div>
    <ViewerNote notes={[{ id: 'pages', text: t('preview.office.pages') }]} />
  {:else if office.installed === null}
    <!-- Asked of the core: whether LibreOffice can show its pages. -->
    <EmptyState scale="page" {text} data-office-pages />
  {:else}
    <CannotShow
      root={props.root}
      path={props.target.path}
      stat={props.stat}
      {text}
      failed={office.errorKey !== null}
      action={pages}
      data-office-pages
    />
  {/if}
</div>
