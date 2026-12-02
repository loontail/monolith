// A commit's message as the commit pane shows it: the Co-authored-by trailers, which its Co-authors
// row says, are left out of the body. Only the last paragraph holds trailers (as git reads them);
// other trailers stay. Git's comment lines at its end (a merge's "# Conflicts:" and the paths under
// it, kept where the message was taken as it was) are apart: git reads the trailers above them, and
// the pane shows them only in the opened body. Pure.

const CO_AUTHOR = /^co-authored-by:/iu;
/** A line git wrote as a comment: "#", then a space, a tab or nothing ("#123" is an issue's number). */
const COMMENT = /^#(?:[ \t]|$)/u;

/** A message's body: what it says, and git's comment lines at its end ('' without any). */
export interface BodyParts {
  text: string;
  comments: string;
}

/** The comment lines at the end of a body, with the blank lines between them, apart from the rest. */
export function bodyParts(body: string): BodyParts {
  const lines = body.trimEnd().split('\n');
  let start = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? '';
    if (COMMENT.test(line)) start = i;
    else if (line.trim() !== '') break;
  }
  return { text: lines.slice(0, start).join('\n').trimEnd(), comments: lines.slice(start).join('\n') };
}

/** The body without the Co-authored-by lines of its last paragraph, and without that paragraph if that was all. */
export function withoutCoAuthors(body: string): string {
  const paragraphs = body.trimEnd().split(/\n[ \t]*\n/u);
  const last = paragraphs.pop();
  if (last === undefined) return body;
  const kept = last.split('\n').filter((line) => !CO_AUTHOR.test(line.trim()));
  if (kept.length > 0 && kept.some((line) => line.trim() !== '')) paragraphs.push(kept.join('\n'));
  return paragraphs.join('\n\n');
}
