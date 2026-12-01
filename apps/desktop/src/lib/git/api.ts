// The UI's way to git: the generated bindings behind a
// swappable target, so tests and the dev mocks can stand in. Every command takes a repository
// id the core handed out; nothing here names a folder for the core to open. What a click starts
// (`gitOp` and its neighbours) is called from event handlers only.

import { Channel } from '@tauri-apps/api/core';
import { commands } from '$lib/ipc/bindings';
import type {
  AccessCheck_Serialize,
  AvatarAsk as AvatarAskOf,
  AvatarFace_Serialize,
  ChangeEntry_Serialize,
  CommandError_Serialize,
  CommitView_Serialize,
  ConflictView_Serialize,
  DiffLine_Serialize,
  DiffSource_Deserialize,
  DiscardFile_Deserialize,
  FileDiff_Serialize,
  ForkParent_Serialize,
  GraphFilter_Deserialize,
  GitEvent_Deserialize,
  GitFailure_Serialize,
  GitOp_Deserialize,
  HeadView_Serialize,
  HistoryPage_Serialize,
  HistoryRow_Serialize,
  HostedRepoView_Serialize,
  HostRepos_Serialize,
  Hunk_Serialize,
  InProgress_Serialize,
  LocalRef_Serialize,
  OpEvent_Deserialize,
  OpNeed_Serialize,
  OpResult_Serialize,
  PrList_Serialize,
  RangeView_Serialize,
  RefsView_Serialize,
  RemoteGroup_Serialize,
  RemoteHosts_Serialize,
  RemoteHostView_Serialize,
  RemoteView_Serialize,
  RemovalCheck_Serialize,
  RepoBrief_Serialize,
  RepoDetail_Serialize,
  RepoIdentity_Serialize,
  RepoList_Serialize,
  RepoView_Serialize,
  ResolveHow_Deserialize,
  StashRef_Serialize,
  SubState_Serialize,
  TagRef_Serialize,
  WorktreeRef_Serialize,
} from '$lib/ipc/bindings';

export type GitApi = Pick<
  typeof commands,
  | 'gitRepos'
  | 'gitRepo'
  | 'gitRefs'
  | 'gitGraph'
  | 'gitFilter'
  | 'gitSearchChanges'
  | 'gitSearchStop'
  | 'gitCommitView'
  | 'gitRangeView'
  | 'gitDiff'
  | 'gitBlob'
  | 'gitBlame'
  | 'gitFileHistory'
  | 'gitInHead'
  | 'gitConflict'
  | 'gitLocate'
  | 'gitPrs'
  | 'gitRemoteHosts'
  | 'gitRemoteRepos'
  | 'gitRemoteSearch'
  | 'gitRemoteParent'
  | 'gitProfileHosts'
  | 'gitProfileRepos'
  | 'gitProfileSearch'
  | 'gitCheckAccess'
  | 'gitAvatars'
  | 'gitOp'
  | 'gitOpCancel'
  | 'gitOutput'
  | 'gitPromptAnswer'
  | 'gitFirstBranch'
  | 'gitInit'
  | 'gitClone'
  | 'gitTrustFolder'
  | 'gitUntrustFolder'
  | 'gitTrustedFolders'
  | 'gitWatch'
  | 'gitUnwatch'
  | 'gitWorktreeCheck'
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

/** A channel for what a command streams; a plain receiver without a core (tests, dev mocks). */
export function gitChannel<T>(): Channel<T> {
  try {
    return new Channel<T>();
  } catch {
    return { onmessage: () => {} } as unknown as Channel<T>;
  }
}

export type GitError = CommandError_Serialize;
export type GitResult<T> = { status: 'ok'; data: T } | { status: 'error'; error: GitError };

export type RepoList = RepoList_Serialize;
export type RepoView = RepoView_Serialize;
export type RepoBrief = RepoBrief_Serialize;
export type HeadView = HeadView_Serialize;
export type HistoryPage = HistoryPage_Serialize;
export type HistoryRow = HistoryRow_Serialize;
export type RepoDetail = RepoDetail_Serialize;
export type RemoteView = RemoteView_Serialize;
export type RepoIdentity = RepoIdentity_Serialize;
export type ChangeEntry = ChangeEntry_Serialize;
export type SubState = SubState_Serialize;
export type InProgress = InProgress_Serialize;
export type RefsView = RefsView_Serialize;
export type LocalRef = LocalRef_Serialize;
export type RemoteGroup = RemoteGroup_Serialize;
export type TagRef = TagRef_Serialize;
export type WorktreeRef = WorktreeRef_Serialize;
export type StashRef = StashRef_Serialize;
export type AvatarAsk = AvatarAskOf;
export type AvatarFace = AvatarFace_Serialize;
export type CommitView = CommitView_Serialize;
export type RangeView = RangeView_Serialize;
export type DiffSource = DiffSource_Deserialize;
export type FileDiff = FileDiff_Serialize;
export type Hunk = Hunk_Serialize;
export type DiffLine = DiffLine_Serialize;
export type ConflictView = ConflictView_Serialize;
export type PrList = PrList_Serialize;
export type RemovalCheck = RemovalCheck_Serialize;
export type GitOp = GitOp_Deserialize;
export type DiscardFile = DiscardFile_Deserialize;
export type ResolveHow = ResolveHow_Deserialize;
export type OpEvent = OpEvent_Deserialize;
export type OpNeed = OpNeed_Serialize;
export type OpResult = OpResult_Serialize;
export type GitFailure = GitFailure_Serialize;
export type RemoteHosts = RemoteHosts_Serialize;
export type RemoteHostView = RemoteHostView_Serialize;
export type HostRepos = HostRepos_Serialize;
export type HostedRepoView = HostedRepoView_Serialize;
export type ForkParent = ForkParent_Serialize;
export type AccessCheck = AccessCheck_Serialize;
export type GitEvent = GitEvent_Deserialize;
export type GraphFilter = GraphFilter_Deserialize;
export type {
  Author,
  AuthorCount,
  BlameCommit,
  BlameView,
  BlobSide,
  ChangeGroup,
  ChangeHit,
  ChangeLine,
  ChangesChunk,
  ChangesEnd,
  ChangesQuery,
  ConflictKind,
  ConflictSide,
  DayRange,
  DiffLineKind,
  DiffWhat,
  FilterChunk,
  FilterEnd,
  FolderState,
  GraphChunk,
  HostAccess,
  GraphEnd,
  GraphRow,
  HeadKind,
  HostKind,
  IgnoreWhat,
  LineSpan,
  Located,
  MergePiece,
  MergeText,
  MergesFilter,
  NewRemote,
  OpAnswer,
  OpNote,
  ParentRef,
  Picks,
  PrItem,
  PrItemState,
  PrLabel,
  PrState,
  PromptKind,
  PushInfo,
  RemoteRef,
  RepoChange,
  RepoChat,
  RepoKind,
  RepoLevel,
  RepoProblem,
  RepoProgram,
  RepoVisibility,
  ResetMode,
  ResolveSide,
  RootRefusal,
  SideNames,
  SwitchTarget,
  TextIn,
  Tip,
  TipKind,
  UndoOff,
  UndoView,
  Upstream,
  UpstreamTo,
  WorktreeFacts,
  WorktreeOrigin,
} from '$lib/ipc/bindings';
