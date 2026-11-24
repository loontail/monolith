// What the timeline's rows of one chat know about its extensions (W3-02c): the chat's MCP
// server rows (init, then `mcp_status`) and the latest context breakdown a Usage view read.
// The chat view provides it once; every row below it (nested ones too) reads it for its
// source chips. Reads only: nothing here asks the CLI for anything (D1).

import { getContext, setContext } from 'svelte';
import type { ContextReport } from '$lib/chat/events';
import { serverRows, type ServerRow } from '$lib/extensions/model';
import type { LiveSession } from '$lib/stores/sessions.svelte';

export interface RowSources {
  /** The chat's MCP servers with their sources. */
  servers(): readonly ServerRow[];
  /** The latest context breakdown (skills' and agents' sources), or null. */
  report(): ContextReport | null;
}

/** The context key (tests pass `new Map([[ROW_SOURCES, sources]])` to `render`). */
export const ROW_SOURCES = Symbol('dardanus.rowSources');

/** The sources of a chat's session (reactive: each call reads the session's state). */
export function sessionSources(session: () => LiveSession | null | undefined): RowSources {
  return {
    servers: () => {
      const s = session();
      return s ? serverRows(s.init?.mcpServers ?? [], s.parts.extensions) : [];
    },
    report: () => session()?.timeline.contextReport?.report ?? null,
  };
}

/** Called by the chat view: its rows read this chat's sources. */
export function provideRowSources(session: () => LiveSession | null | undefined): void {
  setContext(ROW_SOURCES, sessionSources(session));
}

/** The sources of the chat this row belongs to, or null outside a chat view. */
export function rowSources(): RowSources | null {
  return getContext<RowSources | undefined>(ROW_SOURCES) ?? null;
}
