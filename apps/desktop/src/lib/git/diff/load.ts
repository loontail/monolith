// The colours of diffs (./syntax.ts) are a chunk of their own, with the editor's languages: it loads
// once, on the first diff of code, for Git's DiffView and for the rows of a change in a chat
// (`DiffRows` of @monolith/design-system, which takes `loadSyntax` as its `syntax`).

/** The module of the colours. */
export type Syntax = typeof import('./syntax');

let loading: Promise<Syntax> | null = null;

/** The module of the colours; a failed load stays plain and is tried again by the next diff. */
export function loadSyntax(): Promise<Syntax> {
  return (loading ??= import('./syntax').catch((e: unknown) => {
    loading = null;
    throw e;
  }));
}
