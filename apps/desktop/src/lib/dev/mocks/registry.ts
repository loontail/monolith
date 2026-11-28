// DEV ONLY. The registry of the dev mocks: each area file (mocks/<area>.ts) adds
// its flags, its fixtures and seeded histories, and the runtime or data-API methods of its
// part of the app; index.ts lists the areas once.
//
// Real data first: an event the mocks send has the shape a real recording has
// (fixtures/claude/<newest>/events/shapes.json, written by the adapter's event_shapes test). A
// field the UI reads is in that file, or in conformance.test.ts's MOCK_ONLY with why no
// recording has it ("no real sample yet": the capture scenario that will give one, or Monolith's
// own: the file that makes it); conformance.test.ts fails otherwise. A change of an IPC
// signature or a payload changes the mocks with it.

import type { Api } from '$lib/ipc/client';
import type { Runtime } from '$lib/runtime/ports';
import type { WorkspaceApi } from '$lib/workspace';
import type { CommandError, Result } from '$lib/runtime/types';
import type { MockSession, MockWorld } from './world';

/** The runtime's method namespaces, each filled by one or more areas. */
export type RuntimeNamespace =
  | 'profiles'
  | 'sessions'
  | 'trust'
  | 'interactions'
  | 'cli'
  | 'policy'
  | 'worktrees'
  | 'usage'
  | 'extensions'
  | 'permissions'
  | 'attention'
  | 'lifetime';
export type RuntimeParts = { [K in RuntimeNamespace]?: Partial<Runtime[K]> };

export interface MockArea {
  /** The `?devMocks=` flags this area understands, with what each does. */
  readonly flags: Readonly<Record<string, string>>;
  /** Sets the world up from the flags (accounts, chats, trusted folders). */
  init?(world: MockWorld): void;
  /** Stores the seeded chats' histories (not with `empty` or `ref`). */
  seed?(world: MockWorld): void;
  /**
   * With `ref`, in place of `seed`: what the area shows of the approved picture. The projects,
   * accounts and chats are reference.ts's, which comes first.
   */
  reference?(world: MockWorld): void;
  /** Live behaviour after the chat view attached to a session (a reply that streams). */
  afterAttach?(world: MockWorld, session: MockSession): void;
  /** A refusal of a start or send in a project, asked in registry order; null passes. */
  gate?(world: MockWorld, projectId: string): Result<never> | null;
  /** Data API methods (the generated bindings fill the rest). */
  api?(world: MockWorld): Partial<Api>;
  /** Runtime methods by namespace. */
  runtime?(world: MockWorld): RuntimeParts;
  /** The workspace commands (roots, listings, texts). */
  workspace?(world: MockWorld): Partial<WorkspaceApi>;
}

export const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
/** The data API's result type (its error type differs from the runtime's). */
export const okData = <T>(data: T) => ({ status: 'ok' as const, data });
export const fail = (
  code: string,
  message: string,
  kind: CommandError['kind'] = 'refused',
): Result<never> => ({
  status: 'error',
  error: { kind, code, message },
});
export const later = (ms: number, run: () => void) => setTimeout(run, ms);
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Joins the areas' runtime methods; a method two areas define is a programming error. */
export function composeRuntime(parts: readonly RuntimeParts[]): Omit<Runtime, 'available' | 'replayMarker'> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const part of parts)
    for (const [ns, methods] of Object.entries(part)) {
      const target = (out[ns] ??= {});
      for (const [name, method] of Object.entries(methods ?? {})) {
        if (Object.hasOwn(target, name)) throw new Error(`dev mock runtime ${ns}.${name} is defined twice`);
        target[name] = method;
      }
    }
  return out as unknown as Omit<Runtime, 'available' | 'replayMarker'>;
}
