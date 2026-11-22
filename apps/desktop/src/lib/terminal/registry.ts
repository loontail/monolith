// Terminal views that outlive their component (a chat's terminal survives switching to
// another chat and back). Keyed by the source; released when the source is replaced or the
// session is forgotten. Imports no xterm.js code, so stores can release views in tests.

import type { TerminalSource } from '$lib/runtime/ports';

export interface KeptView {
  dispose(): void;
}

const views = new Map<TerminalSource, KeptView>();

export function keptView<T extends KeptView>(source: TerminalSource): T | undefined {
  return views.get(source) as T | undefined;
}

export function keepView(source: TerminalSource, view: KeptView): void {
  views.get(source)?.dispose();
  views.set(source, view);
}

/** Disposes the view of `source`, if one was kept. */
export function releaseView(source: TerminalSource): void {
  views.get(source)?.dispose();
  views.delete(source);
}

export function keptViewCount(): number {
  return views.size;
}
