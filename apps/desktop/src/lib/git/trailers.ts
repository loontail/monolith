// A commit's message as the commit pane shows it: the Co-authored-by trailers, which its Co-authors
// row says, are left out of the body. Only the last paragraph holds trailers (as git reads them);
// other trailers stay. Pure.

const CO_AUTHOR = /^co-authored-by:/iu;

/** The body without the Co-authored-by lines of its last paragraph, and without that paragraph if that was all. */
export function withoutCoAuthors(body: string): string {
  const paragraphs = body.trimEnd().split(/\n[ \t]*\n/u);
  const last = paragraphs.pop();
  if (last === undefined) return body;
  const kept = last.split('\n').filter((line) => !CO_AUTHOR.test(line.trim()));
  if (kept.length > 0 && kept.some((line) => line.trim() !== '')) paragraphs.push(kept.join('\n'));
  return paragraphs.join('\n\n');
}
