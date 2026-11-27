// The text selected inside an element, for "Copy selection".

export function selectionIn(el: Element | null): string {
  const selection = typeof getSelection === 'function' ? getSelection() : null;
  if (!el || !selection || selection.isCollapsed || selection.rangeCount === 0) return '';
  return el.contains(selection.getRangeAt(0).commonAncestorContainer) ? selection.toString() : '';
}
