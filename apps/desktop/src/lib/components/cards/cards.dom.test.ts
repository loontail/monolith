// The card in place of the composer, in the page: the keys
// act only from the chat's column or from nowhere, and only once the card was on screen 700 ms (its
// tab shown, its window in front), never from a held key; Esc does nothing; Deny takes the typed
// reason, and no key allows past it; a guarded card takes no key that approves; the cards page
// through in their order; a question's own words go with Answer; a plan goes on in the mode picked,
// and its feedback is never lost.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show, trusted } from '@monolith/design-system/dom';
import {
  elicitationCard,
  elicitationUrlCard,
  hiddenCard,
  permissionCard,
  planCard,
  questionCard,
} from '$lib/dev/mocks/cards';
import { i18n } from '$lib/i18n/index.svelte';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type {
  ChatSendResult,
  InteractionAnswer,
  InteractionRequest,
  OutgoingMessage,
  Result,
} from '$lib/runtime/types';
import { app, layout, links, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import Dock, { screen } from './fixtures/Dock.svelte';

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
  screen.visible = true;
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

  it('settle again when the chat’s tab comes on screen', async () => {
    open(permissionCard('s1', NOW));
    screen.visible = false;
    show(Dock, { id: 's1' });
    // It came while another tab was on screen, and waited there long enough.
    await settled();
    screen.visible = true;
    // The key and the click follow it at once: on a busy machine, waiting for the frames in
    // between could take the whole 700 ms.
    flushSync();
    $('#inside').focus();
    const key = ctrl('Enter');
    const pressed = trusted('[data-card-allow]');
    expect(($('[data-card-allow]') as HTMLButtonElement).disabled).toBe(true);
    await Promise.all([key, pressed]);
    expect(answer).not.toHaveBeenCalled();
    await settled();
    await ctrl('Enter');
    expect(answers().map((a) => a.optionId)).toEqual(['allow-once']);
  });

  it('settle again when the window comes to the front, without looking off, and take nothing while it is hidden', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    // The click that brings the window focuses it before it lands. The buttons look as they did
    // (no fading out and in again), and take nothing yet.
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(($('[data-card-allow]') as HTMLButtonElement).disabled).toBe(false);
    await trusted('[data-card-allow]');
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    await settled();
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    hidden.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await settled();
    await ctrl('Enter');
    expect(answers().map((a) => a.optionId)).toEqual(['allow-once']);
  });

  it('wait as they look: nothing of the buttons moves while it settles, each time it does', async () => {
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true });
    try {
      open(permissionCard('s1', NOW));
      show(Dock, { id: 's1' });
      await settle();
      const moved = () =>
        animate.mock.contexts.filter((el) => (el as HTMLElement).closest('[data-decision]'));
      expect(moved()).toEqual([]);
      // The gate is as it was: nothing taken meanwhile.
      await trusted('[data-card-allow]');
      expect(answer).not.toHaveBeenCalled();
      await settled();
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(moved()).toEqual([]);
      await trusted('[data-card-allow]');
      expect(answer).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    }
  });

  it('take no held key: a press that began before the card could take one answers nothing', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    const held = await press('Enter', { ctrlKey: true, code: 'Enter', repeat: true });
    expect(held.defaultPrevented).toBe(true);
    expect(answer).not.toHaveBeenCalled();
    await ctrl('Enter');
    expect(answers().map((a) => a.optionId)).toEqual(['allow-once']);
  });

  it('allow nothing past a typed reason: Ctrl+Enter waits, the reason goes with Deny', async () => {
    open(permissionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    // Its keys are in its tooltip and its name, not on it.
    const allow = () => $('[data-card-allow]');
    expect(allow().textContent?.trim()).toBe('Allow once');
    expect(allow().getAttribute('data-tip-keys')).toContain('Ctrl');
    expect(allow().getAttribute('aria-keyshortcuts')).toBe('Control+Enter');
    const reason = $('[data-card-reason]') as HTMLInputElement;
    reason.focus();
    reason.value = 'No, use the staging database';
    reason.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(allow().hasAttribute('data-tip-keys')).toBe(false);
    expect(allow().hasAttribute('aria-keyshortcuts')).toBe(false);
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    await ctrl('Backspace');
    expect(answers()).toEqual([
      {
        optionId: 'deny',
        formValues: null,
        message: 'No, use the staging database',
        destination: null,
        interrupt: false,
      },
    ]);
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
    await settled();
    // A card that came or changed settles again. The key follows the page at once: on a busy
    // machine, waiting for the frames in between could take the whole 700 ms.
    next?.click();
    flushSync();
    expect($('[data-decision]').dataset.decision).toBe('plan');
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    document.querySelectorAll<HTMLButtonElement>('[data-card-pager] button')[0]?.click();
    await settle();
    expect($('[data-decision]').dataset.decision).toBe('permission');
    sessions.requestFocus('mr-plan');
    await settle();
    expect(session.parts.cards.current?.request.id).toBe('mr-plan');
    // Once it was on screen long enough, the key answers the card that was asked for.
    await settled();
    await ctrl('Enter');
    expect(answers().map((a) => [a.optionId, a.formValues])).toEqual([['approve', null]]);
  });
});

describe('the project of a card', { timeout: 20_000 }, () => {
  afterEach(() => {
    layout.dropChat('s2');
    layout.dropChat('s1');
  });

  it('is named only while another project is on screen: the frame names the one that is', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'harbor')];
    app.sessions = [chat('s1', 'p1'), chat('s2', 'p2')];
    open(permissionCard('s1', NOW));
    layout.showChat('s1', 'p1');
    show(Dock, { id: 's1' });
    await settle();
    expect(layout.projectId).toBe('p1');
    expect($('[data-decision]').textContent).not.toContain('atlas');
    layout.showChat('s2', 'p2');
    await settle();
    expect(layout.projectId).toBe('p2');
    expect($('[data-decision]').textContent).toContain('atlas');
  });
});

describe('a question', { timeout: 20_000 }, () => {
  it('sends the user’s own words with Answer, and skips what was skipped', async () => {
    open(questionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    expect($('[data-decision]').textContent).toContain('Which renderer should the terminal use by default?');
    // No answer yet: Next waits for one, and the key does nothing. Its tooltip says why, and no
    // keys while they press nothing.
    await ctrl('Enter');
    expect($('[data-decision] h2').textContent).toContain('Which renderer');
    const next = () => $('[data-card-allow]');
    expect(next().getAttribute('data-tip')).toBe(i18n.t('card.question.choose'));
    expect(next().hasAttribute('data-tip-keys')).toBe(false);
    expect(next().hasAttribute('aria-keyshortcuts')).toBe(false);
    const own = $('[data-question-own]') as HTMLInputElement;
    own.value = 'Canvas 2D';
    own.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    // Answered, it says its keys again.
    expect(next().getAttribute('data-tip-keys')).toContain('Ctrl');
    expect(next().getAttribute('aria-keyshortcuts')).toBe('Control+Enter');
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

  it('takes Ctrl+Enter where the keys choose: on a radio and on a check of a list', async () => {
    open(questionCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    await click('[data-question] [data-choice="WebGL"] button');
    await ctrl('Enter');
    expect($('[data-decision] h2').textContent).toContain('Which checks should run before each commit?');
    // The check that was chosen keeps the focus; its Enter is the card's key all the same.
    await click('[data-question] [data-choice="vitest"] button');
    expect(document.activeElement?.getAttribute('role')).toBe('checkbox');
    await ctrl('Enter');
    expect(answers().map((a) => [a.optionId, a.formValues])).toEqual([
      ['submit', { q0: 'WebGL', q1: ['vitest'] }],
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

  it('goes on in the mode picked, Ask first too: a plain approve alone would go back to the mode before the plan', async () => {
    const mode = vi.spyOn(sessions, 'setModeAfterPlan').mockResolvedValue(true);
    open(planCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    expect($('[data-plan-mode]').textContent).toContain('then Ask first');
    await trusted('[data-card-allow]');
    expect(answers().map((a) => a.optionId)).toEqual(['approve']);
    expect(mode).toHaveBeenCalledTimes(1);
    expect(mode.mock.calls[0]?.slice(0, 2)).toEqual(['s1', 'default']);
    expect(mode.mock.calls[0]?.[2]).toBe(
      'Ask first was not set; the chat went back to the mode it had before the plan',
    );
  });

  it('keeps the feedback in the draft when it cannot be sent, after what was typed there', async () => {
    vi.spyOn(sessions, 'setModeAfterPlan').mockResolvedValue(true);
    const session = open(planCard('s1', NOW));
    session.draft = 'a half-typed message';
    show(Dock, { id: 's1' });
    await settled();
    const feedback = $('[data-card-reason]') as HTMLInputElement;
    feedback.value = 'Start with the ring buffer';
    feedback.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    send.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'notSignedIn', message: 'Sign in again' },
    });
    await trusted('[data-card-allow]');
    await settle();
    expect(answers().map((a) => a.optionId)).toEqual(['approve']);
    expect(send).toHaveBeenCalledTimes(1);
    expect(session.draft).toBe('a half-typed message\n\nStart with the ring buffer');
    expect(session.refusal?.message).toBe('Sign in again');
    // Another send on its way: it waits in the draft too.
    session.draft = '';
    session.sending = true;
    expect(await sessions.sendText('s1', 'Then the tests', true)).toBe(false);
    expect(session.draft).toBe('Then the tests');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('takes no key that approves a plan with hidden characters, and says so', async () => {
    const plan = planCard('s1', NOW);
    const payload = plan.payload as Record<string, unknown>;
    open({
      ...plan,
      payload: { ...payload, toolInput: { plan: '1. Read the code\u200b\n2. Delete the tests' } },
    });
    show(Dock, { id: 's1' });
    await settled();
    expect($('[data-card-line="guard"]').textContent).toBe('Holds hidden characters, shown as codes');
    expect($('[data-card-allow]').textContent).not.toContain('Ctrl');
    await ctrl('Enter');
    expect(answer).not.toHaveBeenCalled();
    await ctrl('Backspace');
    expect(answers().map((a) => a.optionId)).toEqual(['keep-planning']);
  });

  it('approves, then sends the feedback as the next message; a failed answer sends nothing and keeps it', async () => {
    vi.spyOn(sessions, 'setModeAfterPlan').mockResolvedValue(true);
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

describe('a server’s form', { timeout: 20_000 }, () => {
  it('rings each required field that is empty, a choice as an input, once Submit is pressed', async () => {
    open(elicitationCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    const choice = () => $('[data-field="repo"] [data-select]');
    expect(choice().getAttribute('aria-invalid')).toBeNull();
    await trusted('[data-card-allow]');
    await settle();
    expect(answer).not.toHaveBeenCalled();
    expect(choice().getAttribute('aria-invalid')).toBe('true');
    expect($('[data-field="title"] input').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('a server’s address', { timeout: 20_000 }, () => {
  it('is answered only once the user opened it in the link dialog; Cancel leaves the card', async () => {
    open(elicitationUrlCard('s1', NOW));
    show(Dock, { id: 's1' });
    await settled();
    await trusted('[data-card-allow]');
    expect(links.pending?.url).toBe('https://tracker.example.com/oauth/connect?state=mock-state');
    expect(answer).not.toHaveBeenCalled();
    links.cancel();
    await settle();
    expect(answer).not.toHaveBeenCalled();
    expect($('[data-decision]').dataset.decision).toBe('elicitation');
    const pane = links.pane;
    links.pane = { open: vi.fn(), check: async () => true };
    try {
      await trusted('[data-card-allow]');
      await settle();
      expect(links.here).toBe('yes');
      expect(links.confirmPane()).toBe(true);
    } finally {
      links.pane = pane;
    }
    await settle();
    expect(answers().map((a) => a.optionId)).toEqual(['open-url']);
  });
});
