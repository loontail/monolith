// What the chat stories stand on: a chat of the dev mocks' world, its events read, as its tab has it
// once the window shows it. A story's `setup` waits here, so the picture is the chat itself and not
// its spinner; `play` does what only a click does (a turn's work opened, a menu).

import type { SessionListItem } from '$lib/ipc/client';
import { app, sessions } from '$lib/stores';
import type { LiveSession } from '$lib/stores/sessions.svelte';

/** Waits until `ready` holds, or `ms` passed. */
export async function until(ready: () => boolean, ms = 8_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready() && Date.now() < end) await new Promise((done) => setTimeout(done, 40));
}

/** What a chat story is given: the chat, its live session, and the folder it works in. */
export interface ShownChat {
  chat: SessionListItem;
  session: LiveSession;
  cwd: string | null;
}

/** The chat `id` of the mocks, its events read; `more` waits for what the story shows besides. */
export async function shownChat(
  id: string,
  more: (shown: ShownChat) => boolean = () => true,
): Promise<ShownChat> {
  await until(() => app.chat(id) !== undefined);
  const chat = app.chat(id);
  if (!chat) throw new Error(`the mocks have no chat ${id}`);
  // One whose events cannot be read says so in its view.
  await sessions.open(id).catch(() => undefined);
  await until(() => {
    const live = sessions.get(id);
    return live?.loaded === true || (live?.attachError ?? null) !== null;
  });
  const session = sessions.get(id) as LiveSession;
  const cwd = session.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null;
  const shown = { chat, session, cwd };
  await until(() => more(shown));
  return shown;
}

/** A story's `setup` for the chat `id`. */
export const chatSetup = (id: string, more?: (shown: ShownChat) => boolean) => () => shownChat(id, more);

/** The first element `selector` finds in `root`, once it is there. */
export async function find(root: ParentNode, selector: string, ms = 6_000): Promise<HTMLElement | null> {
  await until(() => root.querySelector(selector) !== null, ms);
  return root.querySelector<HTMLElement>(selector);
}

/** Clicks what `selector` finds in `root`, once it is there, as the user does. */
export async function click(root: ParentNode, selector: string, ms?: number): Promise<HTMLElement | null> {
  const el = await find(root, selector, ms);
  el?.click();
  return el;
}

/**
 * Presses what `selector` finds as a pointer does: a menu's trigger opens on the press (a click
 * without one is the keys' and would toggle it again).
 */
export async function press(root: ParentNode, selector: string, ms?: number): Promise<HTMLElement | null> {
  const el = await find(root, selector, ms);
  if (!el) return null;
  const at = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true };
  el.dispatchEvent(new PointerEvent('pointerdown', at));
  el.dispatchEvent(new PointerEvent('pointerup', at));
  return el;
}

/** Waits `ms`, for what a click opened to come in. */
export const settle = (ms = 300) => new Promise((done) => setTimeout(done, ms));

/** Hands `files` to the first file input in `root`, as a pick in the system's dialog does. */
export async function attach(root: ParentNode, files: File[]): Promise<void> {
  const input = (await find(root, 'input[type="file"]')) as HTMLInputElement | null;
  if (!input) return;
  const list = new DataTransfer();
  for (const file of files) list.items.add(file);
  input.files = list.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** A PNG drawn here, as a screenshot the user attaches: a frame with lines of text. */
export async function screenshot(name = 'frame.png'): Promise<File> {
  const canvas = new OffscreenCanvas(320, 200);
  const g = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
  g.fillStyle = '#0b0b0b';
  g.fillRect(0, 0, 320, 200);
  g.strokeStyle = '#6a9ff2';
  g.strokeRect(16, 16, 288, 168);
  g.fillStyle = '#d4d4d4';
  for (let i = 0; i < 5; i++) g.fillRect(32, 40 + i * 26, 200 - i * 28, 10);
  g.fillStyle = '#ff6f61';
  g.fillRect(248, 150, 40, 18);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new File([blob], name, { type: 'image/png' });
}

/** Opens the work of every turn of the transcript on screen, as a click on its line does. */
export async function openWork(root: ParentNode): Promise<void> {
  await find(root, '[data-work-line]');
  for (const line of root.querySelectorAll<HTMLElement>('[data-work-line][aria-expanded="false"]'))
    line.click();
}

/** Opens the work of every turn, then every step in it, as clicks on their lines do. */
export async function openSteps(root: ParentNode): Promise<void> {
  await openWork(root);
  await find(root, '[data-step-toggle]');
  for (const step of root.querySelectorAll<HTMLElement>('[data-step-toggle][aria-expanded="false"]'))
    step.click();
}

/** Types `text` into the composer's field at its caret, as the keys do. */
export async function type(root: ParentNode, text: string): Promise<void> {
  const field = await find(root, '[data-composer-root] [contenteditable], [data-composer-root] textarea');
  if (!field) return;
  field.focus();
  document.execCommand('insertText', false, text);
}
