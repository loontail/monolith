// Blame's code ahead of its first use: the editor's body of a file's tab and Blame's own chunk, so
// a Blame that opens draws at once. Loaded where Blame is a click away, while the page is idle.

export function loadBlameCode(): void {
  // One that does not load is asked for again where it is used, and says so there.
  void import('./FileEdit.svelte').catch(() => {});
  void import('./FileBlame.svelte').catch(() => {});
}
