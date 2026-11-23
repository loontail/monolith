// What a chat's CLI has loaded, a sub-store of the session store (W2-00b): for now the `/`
// menu's commands (`commandsChanged`); its MCP servers and tools come with the init event
// (`session.init`). Shown only; nothing here runs or signs in on its own.

import type { ChatEvent } from '$lib/chat/events';
import { emptyInit, type SessionPart } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** One chat's extension state (`session.parts.extensions`); empty until an area needs it. */
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- the seam later WPs fill
export class SessionExtensions {}

export class ExtensionsStore implements SessionPart {
  onEvent(session: LiveSession, event: ChatEvent): void {
    if (event.type === 'commands')
      session.init = { ...(session.init ?? emptyInit()), commands: event.commands };
  }
}
