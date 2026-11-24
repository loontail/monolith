import { describe, expect, it } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import { FLAGS, MOCK_AREAS } from './areas';
import { rowState } from '$lib/chats';
import { composeRuntime, type RuntimeParts } from './registry';
import { MockWorld } from './world';

const world = (...flags: string[]) => new MockWorld(new Set(flags), Object.values(MOCK_AREAS));
const methods = (rt: Runtime) =>
  (['profiles', 'sessions', 'trust', 'interactions', 'cli', 'worktrees'] as const).flatMap((ns) =>
    Object.keys(rt[ns]).map((name) => `${ns}.${name}`),
  );

describe('dev mock registry (W2-00b)', () => {
  it('knows every flag the scenarios use, each in one area', () => {
    expect(new Set(FLAGS).size).toBe(FLAGS.length);
    for (const flag of [
      'empty',
      'accounts',
      'no-existing',
      'signin-mismatch',
      'signin-changed',
      'signin-notyet',
      'signin-auto',
      'signin-console',
      'signin-nobrowser',
      'demo',
      'long',
      'working',
      'starting',
      'error',
      'trust',
      'trust-changed',
      'trust-empty',
      'trust-blocking',
      'thinking',
      'no-catalog',
      'card-permission',
      'card-read',
      'card-edit',
      'card-write',
      'card-question',
      'card-plan',
      'card-elicitation',
      'cards-closed',
      'refusal-cli',
      'refusal-gate',
      'refusal-identity',
      'refusal-bridge',
      'refusal-signin',
      'action-error',
      'cli-old',
      'cli-missing',
      'perf',
      'bg-agent',
      'sidebar-states',
      'notices',
      'no-thinking-display',
      'worktree',
      'worktree-untrusted',
      'worktree-dirty',
      'bypass',
      'bypass-cli-refusal',
    ])
      expect(FLAGS, flag).toContain(flag);
  });

  it('composes a runtime with exactly the methods of the real port', () => {
    const rt = world('demo').runtime();
    expect(rt.available).toBe(true);
    expect(methods(rt).sort()).toEqual(methods(notConnected).sort());
    for (const name of methods(rt)) {
      const [ns, method] = name.split('.') as [keyof Runtime, string];
      expect(typeof (rt[ns] as unknown as Record<string, unknown>)[method], name).toBe('function');
    }
  });

  it('refuses a runtime method that two areas define', () => {
    const part: RuntimeParts = { cli: { status: async () => notConnected.cli.status() } };
    expect(() => composeRuntime([part, part])).toThrow(/dev mock runtime cli\.status is defined twice/);
  });

  it('fills the data API from the areas', async () => {
    const api = world('demo').api();
    const sessions = await api.listSessions(false);
    const projects = await api.projectsList();
    expect(sessions.status === 'ok' && sessions.data.map((s) => s.session.id)).toEqual([
      'm1',
      'm2',
      'm3',
      'm4',
      'm5',
      'm6',
    ]);
    expect(projects.status === 'ok' && projects.data.length).toBe(2);
    const empty = world('empty');
    expect(empty.chats).toEqual([]);
    expect(empty.views).toEqual([]);
    expect(empty.sessions.size).toBe(0);
  });

  it('seeds through the areas and asks the gates in registry order', async () => {
    const w = world('card-permission');
    expect(w.sessions.get('m2')?.cards.map((c) => c.id)).toEqual(['mr-bash']);
    expect(w.sessions.get('m1')?.events.length).toBeGreaterThan(40);
    expect(w.gate('mockp1')).toBeNull();
    // The session area's refusal comes before the trust area's.
    expect(world('refusal-cli', 'trust').gate('mockp1')).toMatchObject({ error: { code: 'noInstallation' } });
    expect(world('trust').gate('mockp1')).toMatchObject({ error: { code: 'trustRequired' } });
    const start = await world('trust')
      .runtime()
      .sessions.start('mockp1', 'mockwork', notConnectedOptions, () => {});
    expect(start).toMatchObject({ status: 'error', error: { code: 'trustRequired' } });
  });
});

describe('the sidebar states mock (W2-07b)', () => {
  it('lists a row in each stored state, and the interrupted one', async () => {
    const list = await world('sidebar-states').api().listSessions(false);
    const rows = list.status === 'ok' ? list.data : [];
    const byId = Object.fromEntries(rows.map((r) => [r.session.id, rowState(r)]));
    expect(byId).toMatchObject({
      m1: 'working',
      m2: 'attention',
      m3: 'idle',
      m4: 'idle',
      m5: 'error',
      m7: 'interrupted',
      m8: 'working',
    });
    expect(
      rows
        .filter((r) => r.session.projectId === 'mockp2')
        .map((r) => r.session.id)
        .sort(),
    ).toEqual(['m5', 'm6', 'm8']);
  });
});

const notConnectedOptions = { model: null, permissionMode: null, effort: null, ultracode: null };
