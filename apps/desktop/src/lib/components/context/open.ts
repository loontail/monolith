// A file the chat's CLI named (an instruction file, a skill's SKILL.md, an agent's file), opened in
// an editor tab of the chat. The core checks the path against what the CLI reported; a file that is
// gone or not the chat's says so in the panel (`parts.context.openError`).

import type { WsScope } from '$lib/ipc/bindings';
import { sessions } from '$lib/stores';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { openFile } from '$lib/workspace/open';
import { pickedFile } from '$lib/workspace/roots';

export async function openContextFile(session: LiveSession, path: string): Promise<void> {
  const file = await sessions.context.openFile(session, path);
  if (!file) return;
  const scope: WsScope = { kind: 'chat', id: session.id };
  openFile(
    file.path === '' ? pickedFile(scope, file.root) : { scope, base: file.root.path, path: file.path },
    null,
  );
}
