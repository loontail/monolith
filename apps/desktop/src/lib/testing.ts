// Builders for the unit tests (not used by the app).

import type { Profile_Serialize } from '$lib/ipc/bindings';
import type { ProjectItem, SessionListItem } from '$lib/ipc/client';

export function chat(
  id: string,
  projectId: string,
  extra: Partial<SessionListItem['session']> = {},
  lastEventAt: number | null = 0,
  more: Partial<Omit<SessionListItem, 'session'>> = {},
): SessionListItem {
  return {
    session: {
      id,
      providerId: 'claude',
      profileId: 'work1234',
      projectId,
      worktreeId: null,
      transport: 'pty',
      vendorSessions: [],
      title: `Chat ${id}`,
      status: { state: 'idle' },
      parentSessionId: null,
      createdAt: 0,
      archived: false,
      ...extra,
    },
    projectPath: `C:\\src\\${projectId}`,
    profileLabel: 'Work',
    profileColor: '#4f9fd5',
    lastEventAt,
    openInteractions: 0,
    runningSubagents: 0,
    interrupted: false,
    bypass: false,
    ...more,
  };
}

export function project(id: string, name = id, extra: Partial<ProjectItem> = {}): ProjectItem {
  return { id, name, path: `C:\\src\\${id}`, missing: false, ...extra };
}

export function profile(id: string, label: string, pinned = true): Profile_Serialize {
  return {
    id,
    providerId: 'claude',
    label,
    color: '#4f9fd5',
    homeDir: null,
    envAllowlist: [],
    identityPin: pinned
      ? {
          authMethod: 'claude.ai',
          configDirectory: 'C:\\x',
          organizationId: null,
          emailHash: null,
          pinnedAt: 1,
        }
      : null,
    policyFlags: {
      managedKeys: [],
      noSideloadFlags: false,
      noMods: false,
      noHttpHooks: false,
      terminalOnly: false,
      noOtel: false,
      noBypass: false,
      noAgentView: false,
      retentionDays: null,
    },
    createdAt: 0,
  };
}
