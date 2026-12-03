// What a merge brought together, for its details: the branch it took in and the one it went into,
// as git's and the hosts' messages name them, else (where it went) the branch whose tip or own line
// has it; and what its subject says past those names ("Merge branch 'x': what it brought", as agents
// write it). A remote's branch is told by its remote, drawn as the graph's pills are. Pure.

import { branchOf } from './picks';
import { splitRemote } from './refs';

export interface MergeNames {
  /** The branch it took in (its second parent's). */
  readonly from: string | null;
  /** The branch it went into (its first parent's). */
  readonly into: string | null;
  /** What its subject says after the names and a colon; null where it says nothing more. */
  readonly summary: string | null;
}

/** A branch's name in a subject: no space, and no colon (a ref name has none), which may follow it. */
const NAME = String.raw`[^\s:]+`;
/** After the names: a colon and what the merge brought. */
const SUMMARY = String.raw`(?::\s*(?<summary>.*))?`;
const pattern = (names: string) => new RegExp(`^${names}${SUMMARY}$`, 'u');

const PATTERNS: readonly RegExp[] = [
  // GitLab: "Merge branch 'x' into 'y'".
  pattern(String.raw`Merge branch '(?<from>[^']+)' into '(?<into>[^']+)'`),
  // git: "Merge branch 'x'", "… of <address>", "… into y"; and its remote-tracking twin.
  pattern(
    String.raw`Merge (?:remote-tracking )?branch '(?<from>[^']+)'(?: of \S+)?(?: into (?<into>${NAME}))?`,
  ),
  // GitHub: "Merge pull request #57 from owner/branch".
  pattern(String.raw`Merge pull request #\d+ from [^/\s]+\/(?<from>${NAME})`),
  // Written by hand: "Merge x into y", "Merge x".
  pattern(String.raw`Merge (?<from>${NAME}) into (?<into>${NAME})`),
  pattern(String.raw`Merge (?<from>[\w./-]+)`),
];

/** The branches a merge's subject names, and what it says past them; null where it says none. */
export function namesOf(subject: string): MergeNames {
  for (const pattern of PATTERNS) {
    const found = pattern.exec(subject.trim())?.groups;
    if (found)
      return { from: found.from ?? null, into: found.into ?? null, summary: found.summary?.trim() || null };
  }
  return { from: null, into: null, summary: null };
}

/**
 * The branches an octopus merge took in, as git's message names them ("Merge branches 'a', 'b' and
 * 'c' into main"); none where it does not.
 */
export function branchesOf(subject: string): string[] {
  const took = /^Merge (?:remote-tracking )?branches (?<names>.*?)(?: into \S+)?(?::.*)?$/u.exec(
    subject.trim(),
  );
  const names = took?.groups?.names ?? '';
  return [...names.matchAll(/'([^']+)'/gu)].map((m) => m[1] as string);
}

/**
 * The branches of a merge: as its subject names them; where it does not say where, the local branch
 * whose tip it is (HEAD's first), else the one whose own line has it among the commits read.
 */
export function mergeNames(
  id: string,
  subject: string,
  commits: readonly { readonly id: string; readonly parents: readonly string[] }[],
  locals: readonly { readonly name: string; readonly oid: string; readonly current: boolean }[],
): MergeNames {
  const named = namesOf(subject);
  if (named.into !== null) return named;
  const at = locals.filter((b) => b.oid === id).sort((a, b) => Number(b.current) - Number(a.current));
  return { ...named, into: at[0]?.name ?? branchOf(commits, locals, [id]) };
}

/**
 * A branch has this name here now: a local one, or a remote's ("origin/x", or "x" as a pull
 * request's subject names it). Where none has, it may have been deleted or never fetched.
 */
export function branchHere(
  name: string,
  locals: readonly { readonly name: string }[],
  remotes: readonly { readonly name: string; readonly branches: readonly { readonly name: string }[] }[],
): boolean {
  return (
    locals.some((b) => b.name === name) ||
    remotes.some((r) => r.branches.some((b) => b.name === name || `${r.name}/${b.name}` === name))
  );
}

/** A branch's name as a pill has it: a remote's without the remote's, and which remote. */
export function branchName(
  name: string,
  remotes: readonly string[],
): { name: string; remote: string | null } {
  const { remote, branch } = splitRemote(name, remotes);
  return remotes.includes(remote) ? { name: branch, remote } : { name, remote: null };
}
