// The plan document's "Save as Markdown" (docs/design/redesign/chat.md 2.18): the plan as a Markdown
// file where the user picks it in the save dialog. Nothing is written anywhere else, and nothing
// reaches the CLI.

/** A file name from the plan's first heading or line: `terminal-re-attach.md`, else `plan.md`. */
export function planFileName(text: string): string {
  const line =
    text
      .split(/\r?\n/u)
      .map((l) =>
        l
          .replace(/^#+\s*/u, '')
          .replace(/^plan:\s*/iu, '')
          .trim(),
      )
      .find((l) => l !== '') ?? '';
  const slug = line
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60)
    .replace(/-+$/u, '');
  return `${slug || 'plan'}.md`;
}

interface SaveHandle {
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<SaveHandle>;

/**
 * Saves `text` as a Markdown file through the browser's save dialog (the File System Access
 * picker in the app's webview; a download elsewhere). The user's cancel is `cancelled`.
 */
export async function exportMarkdown(text: string, name: string): Promise<'saved' | 'cancelled' | 'failed'> {
  const blob = new Blob([text.endsWith('\n') ? text : `${text}\n`], { type: 'text/markdown' });
  const picker = (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (typeof picker === 'function') {
    try {
      const handle = await picker({
        suggestedName: name,
        types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }],
      });
      const out = await handle.createWritable();
      await out.write(blob);
      await out.close();
      return 'saved';
    } catch (e) {
      return e instanceof DOMException && e.name === 'AbortError' ? 'cancelled' : 'failed';
    }
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return 'saved';
  } catch {
    return 'failed';
  }
}
