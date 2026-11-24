// Server documentation that lsp-client writes through `innerHTML` (completion details and
// signature help: `plugin.docToHTML`, marked's output, raw HTML included). It passes the
// client's `sanitizeHTML` first, and Monolith lets only text through (brief §9.2): the HTML is
// parsed into an inert document (nothing loads, no script runs), its text is read, and that
// text is escaped. No element, attribute, link or style of the server's can come out; line
// breaks are the one thing kept. Hover is drawn by the safe Markdown renderer instead
// (features.ts).

const BLOCKS = 'p, pre, li, tr, h1, h2, h3, h4, h5, h6, blockquote, hr';

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** The text of `html`, escaped, with `<br>` between its lines. */
export function plainHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll('script, style, template')) el.remove();
  for (const el of doc.querySelectorAll('br')) el.replaceWith('\n');
  for (const el of doc.querySelectorAll(BLOCKS)) el.append('\n');
  const text = (doc.body.textContent ?? '').replace(/\n{3,}/gu, '\n\n').trim();
  return text.replace(/[&<>"']/gu, (c) => ESCAPES[c] ?? '').replaceAll('\n', '<br>');
}
