// The Git profiles as the browser sees them (docs/design/browser.md "Identities"): which there
// are, and which one a project or a link belongs to. The store of Git profiles
// (docs/design/redesign/git-profiles.md 2.6) is what serves this; without it there are none, and
// only Private is offered. The dev mocks and tests put their own in (`useBrowserProfiles`).

/** A Git profile, as far as a tab, a menu or a row shows it. */
export interface BrowserProfile {
  readonly id: string;
  readonly label: string;
  /** #rrggbb */
  readonly color: string;
}

export interface BrowserProfiles {
  /** Reads them, once. */
  ensure(): Promise<void>;
  /** In the order of Settings. */
  list(): readonly BrowserProfile[];
  /** The profile of the project's root repository, else the only one its repositories share. */
  ofProject(projectId: string): string | null;
  /** The only profile that has this host connected. */
  ofHost(host: string): string | null;
}

export const noProfiles: BrowserProfiles = {
  ensure: async () => {},
  list: () => [
    { id: 'g1', label: 'Personal', color: '#8457c9' },
    { id: 'g2', label: 'Work', color: '#2f6fd0' },
    { id: 'g3', label: 'Open source', color: '#12877d' },
  ],
  ofProject: () => null,
  ofHost: () => null,
};

let current = $state.raw<BrowserProfiles>(noProfiles);

/** The Git profiles now (read on every call). */
export function browserProfiles(): BrowserProfiles {
  return current;
}

/** Replaces where the Git profiles come from. */
export function useBrowserProfiles(next: BrowserProfiles): void {
  current = next;
}
