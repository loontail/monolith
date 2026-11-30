// What a merge brought together, for its details: the branch it took in and the one it went into,
// as git's and the hosts' messages name them, else (where it went) the branch whose tip or own line
// has it. A remote's branch is told by its remote, drawn as the graph's pills are. Pure.

import { branchOf } from './picks';
import { splitRemote } from './refs';

export interface MergeNames {
  /** The branch it took in (its second parent's). */
  readonly from: string | null;
  /** The branch it went into (its first parent's). */
  readonly into: string | null;
}

const PATTERNS: readonly RegExp[] = [
  // GitLab: "Merge branch 'x' into 'y'".
  /^Merge branch '(?<from>[^']+)' into '(?<into>[^']+)'$/u,
  // git: "Merge branch 'x'", "… of <address>", "… into y"; and its remote-tracking twin.
  /^Merge (?:remote-tracking )?branch '(?<from>[^']+)'(?: of \S+)?(?: into (?<into>\S+))?$/u,
  // GitHub: "Merge pull request #57 from owner/branch".
  /^Merge pull request #\d+ from [^/\s]+\/(?<from>\S+)$/u,
  // Written by hand: "Merge x into y", "Merge x".
  /^Merge (?<from>\S+) into (?<into>\S+)$/u,
  /^Merge (?<from>[\w./-]+)$/u,
];

/** The branches a merge's subject names; null where it names none. */
export function namesOf(subject: string): MergeNames {
  for (const pattern of PATTERNS) {
    const found = pattern.exec(subject.trim())?.groups;
    if (found) return { from: found.from ?? null, into: found.into ?? null };
  }
  return { from: null, into: null };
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
  return { from: named.from, into: at[0]?.name ?? branchOf(commits, locals, [id]) };
}

/** A branch's name as a pill has it: a remote's without the remote's, and which remote. */
export function branchName(
  name: string,
  remotes: readonly string[],
): { name: string; remote: string | null } {
  const { remote, branch } = splitRemote(name, remotes);
  return remotes.includes(remote) ? { name: branch, remote } : { name, remote: null };
}
