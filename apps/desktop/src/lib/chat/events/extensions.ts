// What the chat's CLI has loaded (chat-structured.md 2): its MCP servers and the slash
// commands of the `/` menu.

import { list, obj, str } from './read';
import type { EventParsers } from './registry';

export interface McpServer {
  name: string;
  status: string;
}

/** A slash command the CLI offers (from `initialize` or `system/commands_changed`). */
export interface SlashCommand {
  name: string;
  description: string | null;
  argumentHint: string | null;
}

export type ExtensionsEvent = { type: 'commands'; commands: SlashCommand[] };

export const extensionParsers: EventParsers<ExtensionsEvent> = {
  commandsChanged: ({ p, base }) => ({
    ...base,
    type: 'commands',
    commands: list(p.commands).flatMap((raw) => {
      if (typeof raw === 'string') return [{ name: raw, description: null, argumentHint: null }];
      const c = obj(raw);
      const name = str(c?.name);
      return name ? [{ name, description: str(c?.description), argumentHint: str(c?.argumentHint) }] : [];
    }),
  }),
};
