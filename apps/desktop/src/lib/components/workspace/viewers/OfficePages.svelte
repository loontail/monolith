<script lang="ts">
  // The pages of an office file (W5-05): the user's own LibreOffice converts a copy to PDF, on
  // this click only, and pdf.js shows it in its viewer frame. `button` is the offer; once
  // converted, the PDF takes the whole view.
  import FileType from '@lucide/svelte/icons/file-type';
  import { onMount } from 'svelte';
  import type { FsStat, RootInfo } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId, type TabTarget } from '$lib/layout/tabs';
  import { workspace } from '$lib/workspace';
  import { previewTabs } from '$lib/workspace/previewTabs';
  import type { ViewerProps } from './types';

  let {
    props,
    onpages,
  }: {
    props: ViewerProps;
    /** The converted PDF, as a viewer of its own. */
    onpages: (pdf: { root: RootInfo; target: TabTarget; stat: FsStat }) => void;
  } = $props();
  const t = i18n.t;

  let installed = $state<boolean | null>(null);
  let working = $state(false);
  let error = $state<string | null>(null);
  let alive = true;
  let tab = $derived(targetId('preview', props.target));

  void workspace
    .officeStatus()
    .then((r) => (installed = r.status === 'ok' && r.data.installed))
    .catch(() => (installed = false));

  async function convert(): Promise<void> {
    if (working) return;
    working = true;
    error = null;
    try {
      const r = await workspace.officeConvert(props.root.id, props.target.path);
      if (r.status !== 'ok') {
        error = r.error.code ?? 'failed';
        return;
      }
      // The PDF is the tab's until it closes (or converts again).
      const { id } = r.data;
      previewTabs.onClose(tab, 'pdf', () => void workspace.officeDiscard(id).catch(() => {}));
      const st = await workspace.fsStat(id, ['']);
      const stat = st.status === 'ok' ? st.data[0]?.stat : null;
      if (!stat) {
        error = 'failed';
        return;
      }
      const pdf = { root: r.data, target: { ...props.target, path: '' }, stat: stat as FsStat };
      previewTabs.set(tab, 'pdf', { pdf, tag: props.stat.version.tag });
      if (alive) onpages(pdf);
    } catch {
      error = 'failed';
    } finally {
      working = false;
    }
  }

  function words(code: string): string {
    switch (code) {
      case 'notInstalled':
        return t('preview.office.notInstalled');
      case 'timedOut':
        return t('preview.office.timedOut');
      case 'busy':
        return t('preview.office.busy');
      default:
        return t('preview.office.failed');
    }
  }

  // The tab shows again: the pages of the same version are still there.
  onMount(() => {
    const kept = previewTabs.get<{
      pdf: { root: RootInfo; target: TabTarget; stat: FsStat };
      tag: string;
    } | null>(tab, 'pdf');
    if (kept && kept.tag === props.stat.version.tag) onpages(kept.pdf);
    return () => {
      alive = false;
    };
  });
</script>

<div
  class="flex flex-wrap items-center gap-2"
  data-office-pages={installed === null ? 'asking' : installed ? 'installed' : 'missing'}
>
  {#if installed}
    <button
      type="button"
      class="flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-[12.5px] text-body hover:bg-hover disabled:opacity-60"
      disabled={working}
      title={t('preview.office.hint')}
      data-office-convert
      onclick={() => void convert()}
    >
      <FileType class="size-3.5" />{working ? t('preview.office.working') : t('preview.office.show')}
    </button>
  {:else if installed === false}
    <span class="text-[12px] text-faint">{t('preview.office.notInstalled')}</span>
  {/if}
  {#if error}<span class="text-[12px] text-state-attention" role="status">{words(error)}</span>{/if}
</div>
