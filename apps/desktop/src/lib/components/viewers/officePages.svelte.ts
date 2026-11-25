// The pages of an office file (W5-05; files-editor.md 2.11): the user's own LibreOffice converts a
// copy to PDF, on the click of "Show pages" only, and pdf.js shows it in its viewer frame. The PDF is
// the tab's until it closes, converts again or goes back to the outline; a tab that shows again finds
// the pages of the same version.

import type { FsStat, RootInfo } from '$lib/ipc/bindings';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { targetId, type TabTarget } from '$lib/layout/strip';
import { workspace } from '$lib/workspace';
import { previewTabs } from '$lib/workspace/previewTabs';
import type { ViewerProps } from './types';

export interface ConvertedPages {
  root: RootInfo;
  target: TabTarget;
  stat: FsStat;
}

const WORDS: Readonly<Record<string, MessageKey>> = {
  notInstalled: 'preview.office.notInstalled',
  timedOut: 'preview.office.timedOut',
  busy: 'preview.office.busy',
};

export class OfficePages {
  /** LibreOffice is on this computer; null while it is asked. */
  installed = $state<boolean | null>(null);
  working = $state(false);
  /** Why the last conversion failed. */
  error = $state<string | null>(null);
  pages = $state.raw<ConvertedPages | null>(null);
  readonly #props: () => ViewerProps;
  #alive = true;

  constructor(props: () => ViewerProps) {
    this.#props = props;
    void workspace
      .officeStatus()
      .then((r) => (this.installed = r.status === 'ok' && r.data.installed))
      .catch(() => (this.installed = false));
    const kept = previewTabs.get<{ pdf: ConvertedPages; tag: string } | null>(this.#tab, 'pdf');
    if (kept && kept.tag === props().stat.version.tag) this.pages = kept.pdf;
  }

  get #tab(): string {
    return targetId('file', this.#props().target);
  }

  /** "Show pages": the click that runs LibreOffice. */
  async convert(): Promise<void> {
    if (this.working) return;
    const props = this.#props();
    const tab = this.#tab;
    this.working = true;
    this.error = null;
    try {
      const r = await workspace.officeConvert(props.root.id, props.target.path);
      if (r.status !== 'ok') {
        this.error = r.error.code ?? 'failed';
        return;
      }
      const { id } = r.data;
      previewTabs.onClose(tab, 'pdf', () => void workspace.officeDiscard(id).catch(() => {}));
      const st = await workspace.fsStat(id, ['']);
      const stat = st.status === 'ok' ? st.data[0]?.stat : null;
      if (!stat) {
        this.error = 'failed';
        return;
      }
      const pdf = { root: r.data, target: { ...props.target, path: '' }, stat: stat as FsStat };
      previewTabs.set(tab, 'pdf', { pdf, tag: props.stat.version.tag });
      if (this.#alive) this.pages = pdf;
    } catch {
      this.error = 'failed';
    } finally {
      this.working = false;
    }
  }

  /** Back to the outline: the converted copy goes. */
  back(): void {
    previewTabs.finish(this.#tab, 'pdf');
    previewTabs.set(this.#tab, 'pdf', null);
    this.pages = null;
  }

  /** What to say of the last failure. */
  get errorKey(): MessageKey | null {
    return this.error === null ? null : (WORDS[this.error] ?? 'preview.office.failed');
  }

  destroy(): void {
    this.#alive = false;
  }
}
