// Whether a modal dialog is open over the window: nothing behind it acts on keys (shell.md 2.14).

/** Every modal dialog says so itself; one that is on its way out does not count. */
export function modalOpen(root: ParentNode = document): boolean {
  return root.querySelector('[aria-modal="true"]:not([data-state="closed"])') !== null;
}
