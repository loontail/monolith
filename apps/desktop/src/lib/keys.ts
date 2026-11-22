// Window-level shortcuts (brief 8.7). Physical key codes keep them working in any
// keyboard layout (Ctrl+Shift+P is Ctrl+Shift+З on a Russian layout).

export type Shortcut = 'palette' | 'settings' | 'escape';

export type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>;

export const SHORTCUT_LABELS: Readonly<Record<Exclude<Shortcut, 'escape'>, string>> = {
  palette: 'Ctrl+Shift+P',
  settings: 'Ctrl+,',
};

export function shortcutFor(e: KeyLike): Shortcut | null {
  if (e.altKey || e.metaKey) return null;
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyP') return 'palette';
  if (e.ctrlKey && !e.shiftKey && e.code === 'Comma') return 'settings';
  if (!e.ctrlKey && !e.shiftKey && e.key === 'Escape') return 'escape';
  return null;
}
