// Who wrote each line of a file last (docs/design/redesign/git.md 2.7): the saved text beside git's
// blame, the author's first word and the age on the first line of each run, nothing on lines that are not
// committed. Pure.

import { shortAge } from '$lib/age';
import type { BlameCommit, BlameView } from './api';

export interface BlameLine {
  /** 1-based. */
  readonly line: number;
  readonly text: string;
  /** Null: the line is not committed yet. */
  readonly commit: BlameCommit | null;
  /** The first line of a run of one commit: it says who. */
  readonly first: boolean;
}

/** The lines of a text with the commit each one came from. */
export function blameLines(text: readonly string[], blame: BlameView): BlameLine[] {
  return text.map((line, i) => {
    const at = blame.lines[i];
    const commit = at === undefined ? undefined : blame.commits[at];
    const known = commit && !commit.uncommitted ? commit : null;
    return {
      line: i + 1,
      text: line,
      commit: known,
      first: known !== null && (i === 0 || blame.lines[i - 1] !== at),
    };
  });
}

/** "Sam 3 d": the author's first word and how long ago. */
export function whoOf(commit: BlameCommit, now: number): string {
  const name = commit.author.name.trim().split(/\s+/u)[0] || commit.author.email;
  return `${name} ${shortAge(commit.time, now)}`;
}

/** A text's lines as git counts them: the end of the last line starts no other one. */
export function textLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/u);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

/** The text of a picture-free blob: UTF-8, or UTF-16 by its byte order mark. */
export function decodeBlob(bytes: ArrayBuffer): string | null {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const all = new Uint8Array(bytes);
  // A NUL in the first 8000 bytes: git's own test for a binary file.
  if (all.subarray(0, 8000).includes(0)) return null;
  return new TextDecoder('utf-8').decode(bytes);
}
