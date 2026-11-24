// The UI's way to W4-04's git commands: the generated bindings behind a swappable target,
// like `workspace` in $lib/workspace, so tests and the dev mocks can stand in. Every
// command takes a repository id the core handed out in `gitRepos`; nothing here names a
// path for the core to open.

import { commands } from '$lib/ipc/bindings';
import type {
  CommandError_Serialize,
  CommitDetailsView_Serialize,
  CommitDone_Serialize,
  CommitRow,
  DiffSource_Deserialize,
  FileDiff,
  GitLog_Serialize,
  GitRefKind,
  GitWrite,
  HookPlan_Serialize,
  RefView_Serialize,
  RepoList_Serialize,
  RepoStatus_Serialize,
  RepoView_Serialize,
  StatusFile_Serialize,
} from '$lib/ipc/bindings';

export type GitApi = Pick<
  typeof commands,
  | 'gitRepos'
  | 'gitStatus'
  | 'gitLog'
  | 'gitCommitDetails'
  | 'gitDiff'
  | 'gitHooks'
  | 'gitStage'
  | 'gitUnstage'
  | 'gitCommit'
  | 'gitSwitch'
  | 'gitBranchCreate'
  | 'wsRoots'
  | 'wsWatch'
  | 'wsUnwatch'
>;

let target: GitApi = commands;

/** Forwards every call to the current target (the bindings, a test fake or the dev mocks). */
export const gitApi: GitApi = new Proxy({} as GitApi, {
  get: (_, key) => target[key as keyof GitApi],
});

/** Replaces what `gitApi` calls (tests and the dev mocks only). */
export function useGitApi(next: GitApi): void {
  target = next;
}

export const gitBindings: GitApi = commands;

export type GitError = CommandError_Serialize;
export type RepoList = RepoList_Serialize;
export type Repo = RepoView_Serialize;
export type RepoStatus = RepoStatus_Serialize;
export type StatusFile = StatusFile_Serialize;
export type GitLog = GitLog_Serialize;
export type Commit = CommitRow;
export type GitRef = RefView_Serialize;
export type RefKind = GitRefKind;
export type CommitDetails = CommitDetailsView_Serialize;
export type CommitDone = CommitDone_Serialize;
export type DiffSource = DiffSource_Deserialize;
export type { FileDiff, GitWrite };
export type HookPlan = HookPlan_Serialize;
