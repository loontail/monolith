// The browser pane's engine as the UI sees it: the desktop IPC
// implements it; `notConnectedBrowser` refuses everything (tests, a page outside the app);
// debug builds can swap in the dev mocks (`useBrowserPort`, called only from $lib/dev).
//
// The UI talks to these calls and the engine's capability flags only: nothing here names the
// engine. Every call that answers a page or changes a choice is made from a click.

import type { MarkSign } from '@monolith/design-system/identity';
import { commands, events } from '$lib/ipc/bindings';
import type {
  Answer,
  BrowserProfileChange_Deserialize,
  BrowserProfileView_Serialize,
  BrowserSettings_Serialize,
  Chord,
  ColorScheme,
  CommandError_Serialize,
  FindRequest,
  HistoryAction,
  Identity,
  LocalServer,
  PaneHole,
  PaneRect,
  ProjectBrowserProfile,
  SiteFeature,
  SiteRule,
} from '$lib/ipc/bindings';
import type { BrowserStatus, EngineEvent, TabInfo } from './model';

export type BrowserResult<T> = { status: 'ok'; data: T } | { status: 'error'; error: CommandError_Serialize };
export type BrowserSettings = BrowserSettings_Serialize;
/** A browser profile: whose sign-ins a page uses. */
export type BrowserProfile = BrowserProfileView_Serialize;
/** What of a profile changes; what is left out stays. */
export type BrowserProfileChange = BrowserProfileChange_Deserialize;
export type {
  Answer,
  ColorScheme,
  FindRequest,
  HistoryAction,
  LocalServer,
  PaneHole,
  PaneRect,
  ProjectBrowserProfile,
  SiteFeature,
  SiteRule,
};

export interface BrowserPort {
  /** False outside the app. */
  readonly available: boolean;
  /** What the pane can do, its profiles, tabs and settings. Starts nothing. */
  status(): Promise<BrowserResult<BrowserStatus>>;
  open(identity: Identity, address: string | null): Promise<BrowserResult<TabInfo>>;
  openFile(root: string, path: string): Promise<BrowserResult<TabInfo>>;
  close(tab: number): Promise<BrowserResult<null>>;
  navigate(tab: number, address: string): Promise<BrowserResult<null>>;
  history(tab: number, action: HistoryAction): Promise<BrowserResult<null>>;
  /** `holes`: what the app draws over the pane; only an engine that can (`cutouts`) is given any. */
  place(
    rect: PaneRect | null,
    active: number | null,
    holes: readonly PaneHole[],
  ): Promise<BrowserResult<null>>;
  /** The page, or (null) the app's own UI. */
  focus(tab: number | null): Promise<BrowserResult<null>>;
  /** The app's chords a page hands over; they replace the last ones. */
  setChords(chords: Chord[]): Promise<BrowserResult<null>>;
  /** The colours pages are asked for. */
  setTheme(scheme: ColorScheme): Promise<BrowserResult<null>>;
  /** Whether a link's address may open here; nothing opens. */
  check(address: string): Promise<BrowserResult<null>>;
  /** What was found comes as an event. */
  find(tab: number, request: FindRequest): Promise<BrowserResult<null>>;
  /** Returns the size it has now, in percent. */
  zoom(tab: number, percent: number): Promise<BrowserResult<number>>;
  /** The servers of the projects that run now, those of `project` first. Nothing is sent to them. */
  localServers(project: string | null): Promise<BrowserResult<LocalServer[]>>;
  answer(tab: number, prompt: number, answer: Answer): Promise<BrowserResult<null>>;
  capture(tab: number): Promise<BrowserResult<string>>;
  suspend(tab: number, suspended: boolean): Promise<BrowserResult<null>>;
  devTools(tab: number): Promise<BrowserResult<null>>;
  cancelDownload(id: number): Promise<BrowserResult<null>>;
  showDownload(id: number): Promise<BrowserResult<null>>;
  localWeb(tab: number, hosts: string[]): Promise<BrowserResult<TabInfo>>;
  setSettings(settings: BrowserSettings): Promise<BrowserResult<null>>;
  sites(identity: Identity): Promise<BrowserResult<SiteRule[]>>;
  forgetSite(identity: Identity, origin: string, feature: SiteFeature): Promise<BrowserResult<null>>;
  clearData(identity: Identity): Promise<BrowserResult<null>>;
  /** A new profile, the last of the list, with its colour and its sign (nothing chosen: its letter). */
  createProfile(label: string, color: string, sign: MarkSign): Promise<BrowserResult<BrowserProfile>>;
  updateProfile(id: string, change: BrowserProfileChange): Promise<BrowserResult<null>>;
  reorderProfiles(ids: string[]): Promise<BrowserResult<null>>;
  /** Its pages close and its data goes; never the last one. */
  removeProfile(id: string): Promise<BrowserResult<null>>;
  /** The projects whose new tabs open as a profile of their own. */
  projectProfiles(): Promise<BrowserResult<ProjectBrowserProfile[]>>;
  setProjectProfile(project: string, profile: string | null): Promise<BrowserResult<null>>;
  /** The profiles, or a project's choice, are others now, by this window or another; returns how to stop. */
  listenProfiles(on: () => void): () => void;
  /** The engine's events, in order; returns how to stop. */
  listen(on: (events: EngineEvent[], dropped: number) => void): () => void;
}

async function run<T>(call: () => Promise<BrowserResult<T>>): Promise<BrowserResult<T>> {
  try {
    return await call();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { status: 'error', error: { kind: 'platform', code: null, message } };
  }
}

export const ipcBrowser: BrowserPort = {
  available: true,
  status: () => run(() => commands.browserStatus()),
  open: (identity, address) => run(() => commands.browserOpen(identity, address)),
  openFile: (root, path) => run(() => commands.browserOpenFile(root, path)),
  close: (tab) => run(() => commands.browserClose(tab)),
  navigate: (tab, address) => run(() => commands.browserNavigate(tab, address)),
  history: (tab, action) => run(() => commands.browserHistory(tab, action)),
  place: (rect, active, holes) => run(() => commands.browserPlace(rect, active, [...holes])),
  focus: (tab) => run(() => commands.browserFocus(tab)),
  setChords: (chords) => run(() => commands.browserSetChords(chords)),
  setTheme: (scheme) => run(() => commands.browserSetTheme(scheme)),
  check: (address) => run(() => commands.browserCheck(address)),
  find: (tab, request) => run(() => commands.browserFind(tab, request)),
  zoom: (tab, percent) => run(() => commands.browserZoom(tab, percent)),
  localServers: (project) => run(() => commands.browserLocalServers(project)),
  answer: (tab, prompt, answer) => run(() => commands.browserAnswer(tab, prompt, answer)),
  capture: (tab) => run(() => commands.browserCapture(tab)),
  suspend: (tab, suspended) => run(() => commands.browserSuspend(tab, suspended)),
  devTools: (tab) => run(() => commands.browserDevTools(tab)),
  cancelDownload: (id) => run(() => commands.browserDownloadCancel(id)),
  showDownload: (id) => run(() => commands.browserDownloadShow(id)),
  localWeb: (tab, hosts) => run(() => commands.browserLocalWeb(tab, hosts)),
  setSettings: (settings) => run(() => commands.browserSetSettings(settings)),
  sites: (identity) => run(() => commands.browserSites(identity)),
  forgetSite: (identity, origin, feature) => run(() => commands.browserSiteForget(identity, origin, feature)),
  clearData: (identity) => run(() => commands.browserClearData(identity)),
  createProfile: (label, color, sign) =>
    run(() => commands.browserProfileCreate(label, color, sign.glyph, sign.emoji, sign.letters)),
  updateProfile: (id, change) => run(() => commands.browserProfileUpdate(id, change)),
  reorderProfiles: (ids) => run(() => commands.browserProfileReorder(ids)),
  removeProfile: (id) => run(() => commands.browserProfileRemove(id)),
  projectProfiles: () => run(() => commands.browserProjectProfiles()),
  setProjectProfile: (project, profile) => run(() => commands.browserSetProjectProfile(project, profile)),
  listenProfiles: (on) => stopping(events.browserProfilesChanged.listen(on)),
  listen: (on) => stopping(events.browserChanged.listen((e) => on(e.payload.events, e.payload.dropped))),
};

function stopping(listening: Promise<() => void>): () => void {
  // Outside the app there are no events.
  const stop = listening.catch(() => () => {});
  return () => void stop.then((f) => f());
}

const refuse = async (): Promise<BrowserResult<never>> => ({
  status: 'error',
  error: {
    kind: 'unavailable',
    code: 'browserUnsupported',
    message: 'The browser is not part of this build.',
  },
});

export const notConnectedBrowser: BrowserPort = {
  available: false,
  status: refuse,
  open: refuse,
  openFile: refuse,
  close: refuse,
  navigate: refuse,
  history: refuse,
  place: refuse,
  focus: refuse,
  setChords: refuse,
  setTheme: refuse,
  check: refuse,
  find: refuse,
  zoom: refuse,
  localServers: refuse,
  answer: refuse,
  capture: refuse,
  suspend: refuse,
  devTools: refuse,
  cancelDownload: refuse,
  showDownload: refuse,
  localWeb: refuse,
  setSettings: refuse,
  sites: refuse,
  forgetSite: refuse,
  clearData: refuse,
  createProfile: refuse,
  updateProfile: refuse,
  reorderProfiles: refuse,
  removeProfile: refuse,
  projectProfiles: refuse,
  setProjectProfile: refuse,
  listenProfiles: () => () => {},
  listen: () => () => {},
};

let current: BrowserPort = ipcBrowser;

/** The port in use now (the stores read it on every call). */
export function browserPort(): BrowserPort {
  return current;
}

/** Replaces the port; only the dev mocks and tests call this. */
export function useBrowserPort(next: BrowserPort): void {
  current = next;
}
