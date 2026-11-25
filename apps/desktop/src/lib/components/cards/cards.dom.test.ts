// The card in place of the composer, in the page (docs/design/redesign/chat.md 2.13, 2.18): the keys
// act only from the chat's column or from nowhere, and only once the card was on screen 700 ms; Esc
// does nothing; Deny takes the typed reason; a guarded card takes no key that approves; the cards
// page through in their order; a question's own words go with Answer; a plan's feedback is never
// lost.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show, trusted } from '$lib/components/ui/dom';
import { hiddenCard, permissionCard, planCard, questionCard } from '$lib/dev/mocks/cards';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type {
  ChatSendResult,
  InteractionAnswer,
  InteractionRequest,
  OutgoingMessage,
  Result,
} from '$lib/runtime/types';
import { app, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import Dock from './fixtures/Dock.svelte';

const NOW = Date.now();
const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const before = runtime();
let answer: ReturnType<typeof vi.fn<(id: string, a: InteractionAnswer) => Promise<Result<null>>>>;
let send: ReturnType<typeof vi.fn<(id: string, m: OutgoingMessage) => Promise<Result<ChatSendResult>>>>;

function open(...requests: InteractionRequest[]): LiveSession {
  const session = new LiveSession('s1');
  sessions.live.set('s1', session);
  session.cards = requests.map((request) => ({ request, status: 'open', answeredWith: null, error: null }));
  return session;
}

/** The card was on screen long enough to take an answer. */
const settled = async () => {
  await new Promise((done) => setTimeout(done, 750));
  await settle();
};
const ctrl = (key: string, code = key) => press(key, { ctrlKey: true, code });
const answers = () => answer.mock.calls.map(([, a]) => a);

beforeEach(() => {
  answer = vi.fn(async () => ok(null));
  send = vi.fn(async () => ok<ChatSendResult>({ itemId: null, held: false, queued: false, reason: null }));
  useRuntime({
    ...notConnected,
    available: true,
    interactions: { open: vi.fn(async () => ok([])), answer },
    sessions: { ...notConnected.sessions, send },
  });
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('s1', 'p1')];
});

afterEach(async () => {
  await cleanup();
  sessions.live.delete('s1');
  sessions.focusRequest = null;
  app.sessions = [];
  app.projects = [];
  useRuntime(before);
  vi.restoreAllMocks();
});

describe('the keys of a card', { timeout: 20_000 }, () => {
  it('answer nothing in the first 700 ms, then Ctrl+Enter allows once from nowhere', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    (document.activeElement as HTMLElement | null)?.blur();
    await ctrl('Enter');
    await trusted('[data-card-allow]');
    expect(answer).not.toHaveBeenCalled();
    await settled();
    await ctrl('Enter');
    expect(answers()).toEqual([
      { optionId: 'allow-once', formValues: null, message: null, destination: null, interrupt: false },
    ]);
  });

  it('act only from the chat’s column, and only while its tab is on screen', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1', visible: false });
    await settled();
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    await cleanup();
    show(Dock, { id: 's1' });
    await settled();
    $('#outside').focus();
    await ctrl('Enter');
    await ctrl('Backspace');
    expect(answer).not.toHaveBeenCalled();
    $('#inside').focus();
    await ctrl('Enter');
    expect(answers().map((a) => a.optionId)).toEqual(['allow-once']);
  });

  it('Esc changes nothing and stops nothing', async () => {
    const session = open(permissionCard('s1', NOW));
    session.running = true;
    session.state = 'working';
    const stop = vi.spyOn(sessions, 'stopWork');
    show(Dock, { id: 's1' });
    await settled();
    $('[data-decision]').focus();
    const esc = await press('Escape');
    expect(answer).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(esc.defaultPrevented).toBe(false);
    // Ctrl+. is Stop, with the card there.
    await ctrl('.', 'Period');
    expect(stop).toHaveBeenCalledWith('s1');
    expect(answer).not.toHaveBeenCalled();
  });

  it('Deny goes with the typed reason, by the button, Enter or Ctrl+Backspace', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    const reason = $('[data-card-reason]') as HTMLInputElement;
    reason.focus();
    reason.value = 'Run only the unit tests';
    reason.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await ctrl('Backspace');
    expect(answers()).toEqual([
      {
        optionId: 'deny',
        formValues: null,
        message: 'Run only the unit tests',
        destination: null,
        interrupt: false,
      },
    ]);
  });

  it('Ctrl+Backspace in another field with text is that field’s', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    const inside = $('#inside') as HTMLTextAreaElement;
    inside.focus();
    inside.value = 'a draft';
    const event = await ctrl('Backspace');
    expect(event.defaultPrevented).toBe(false);
    expect(answer).not.toHaveBeenCalled();
  });

  it('a guarded card takes no key that approves; Deny still works', async () => {
    open(hiddenCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    expect($('[data-card-allow]').textContent).not.toContain('Ctrl');
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    await ctrl('Backspace');
    expect(answers().map((a) => a.optionId)).toEqual(['deny']);
  });
});

describe('"Always allow…"', { timeout: 20_000 }, () => {
  const row = (text: string) => {
    const el = all('[role^="menuitem"]').find((r) => r.textContent?.includes(text));
    if (!el) throw new Error(`no row ${text}`);
    return el;
  };

  it('saves to the scope picked and allows on that click', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    await click('[data-always]');
    expect(all('[role="menu"] [role^="menuitem"]').map((r) => r.textContent?.trim())).toEqual([
      'In this project, for me',
      'In this chat',
      'In this project, for everyone',
      'In all my projects',
    ]);
    await click(row('In this chat'));
    expect(answers()).toEqual([
      { optionId: 'always-0', formValues: null, message: null, destination: 'session', interrupt: false },
    ]);
  });

  it('asks once more before it saves for everyone in the project', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    await click('[data-always]');
    await click(row('In this project, for everyone'));
    expect(answer).not.toHaveBeenCalled();
    const question = $('[role="alertdialog"]');
    expect(question.textContent).toContain('Save for everyone in this project?');
    await settled();
    const yes = [...question.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Save for everyone'),
    );
    if (!yes) throw new Error('no confirm button');
    await trusted(yes);
    expect(answers()).toEqual([
      {
        optionId: 'always-0',
        formValues: null,
        message: null,
        destination: 'projectSettings',
        interrupt: false,
      },
    ]);
  });
});

describe('several cards', { timeout: 20_000 }, () => {
  it('show the oldest first and page through, and one asked for comes first', async () => {
    const session = open(permissionCard('s1', NOW), planCard('s1', NOW));
    show(Dock, { id: 's1' });
    expect($('[data-decision]').dataset.decision).toBe('permission');
    const [prev, next] = [...document.querySelectorAll<HTMLButtonElement>('[data-card-pager] button')];
    expect(prev?.disabled).toBe(true);
    next?.click();
    await settle();
    expect($('[data-decision]').dataset.decision).toBe('plan');
    // A card that came or changed settles again.
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    document.querySelectorAll<HTMLButtonElement>('[data-card-pager] button')[0]?.click();
    await settle();
    expect($('[data-decision]').dataset.decision).toBe('permission');
    sessions.requestFocus('mr-plan');
    await settle();
    expect(session.parts.cards.current?.request.id).toBe('mr-plan');
  });
});

describe('a question', { timeout: 20_000 }, () => {
  it('sends the user’s own words with Answer, and skips what was skipped', async () => {
    open(questionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    expect($('[data-decision]').textContent).toContain('Which renderer should the terminal use by default?');
    // No answer yet: Next waits for one, and the key does nothing.
    await ctrl('Enter');
    expect($('[data-decision] h2').textContent).toContain('Which renderer');
    const own = $('[data-question-own]') as HTMLInputElement;
    own.value = 'Canvas 2D';
    own.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await trusted('[data-card-allow]');
    expect($('[data-decision] h2').textContent).toContain('Which checks should run before each commit?');
    expect(document.querySelectorAll('[data-dot="done"]')).toHaveLength(1);
    // Back keeps the answer.
    $('[data-question-back]').click();
    await settle();
    expect(($('[data-question-own]') as HTMLInputElement).value).toBe('Canvas 2D');
    await trusted('[data-card-allow]');
    // The last one is skipped: Answer sends the first alone.
    await trusted('[data-question-skip]');
    expect(answers()).toEqual([
      {
        optionId: 'submit',
        formValues: { q0: 'Canvas 2D' },
        message: null,
        destination: null,
        interrupt: false,
      },
    ]);
  });

  it('declines when every question was skipped; a digit chooses and never answers', async () => {
    open(questionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    $('[data-question] [data-choice="WebGL"] button').focus();
    await press('2', { code: 'Digit2' });
    expect(answer).not.toHaveBeenCalled();
    expect(($('[data-choice="DOM"] button') as HTMLElement).getAttribute('aria-checked')).toBe('true');
    await trusted('[data-question-skip]');
    await trusted('[data-question-skip]');
    expect(answers().map((a) => [a.optionId, a.formValues])).toEqual([['decline', null]]);
  });
});

describe('a plan', { timeout: 20_000 }, () => {
  it('sends the feedback with Keep planning', async () => {
    open(planCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    const feedback = $('[data-card-reason]') as HTMLInputElement;
    feedback.value = 'Split the second step';
    feedback.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await trusted('[data-card-deny]');
    expect(answers()).toEqual([
      {
        optionId: 'keep-planning',
        formValues: null,
        message: 'Split the second step',
        destination: null,
        interrupt: false,
      },
    ]);
    expect(send).not.toHaveBeenCalled();
  });

  it('approves, then sends the feedback as the next message; a failed answer sends nothing and keeps it', async () => {
    open(planCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    const feedback = $('[data-card-reason]') as HTMLInputElement;
    feedback.value = 'Start with the ring buffer';
    feedback.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    answer.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'notRunning', message: 'no' },
    });
    await trusted('[data-card-allow]');
    expect(send).not.toHaveBeenCalled();
    expect(($('[data-card-reason]') as HTMLInputElement).value).toBe('Start with the ring buffer');
    expect($('[data-card-error]').textContent).toContain('Not sent: no');
    await trusted('[data-card-allow]');
    await settle();
    expect(answers().map((a) => a.optionId)).toEqual(['approve', 'approve']);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toMatchObject({ text: 'Start with the ring buffer' });
  });
});
