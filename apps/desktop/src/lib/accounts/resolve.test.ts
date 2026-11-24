// W3-04 "Accept": the `resolveAccount` table (profiles.md 3.2), removed accounts skipped,
// signed-out ones kept, the same result for any rate-limit or usage state (C5), the
// contradiction line, folder-rule patterns as the core checks them, and the sidebar
// avatars hidden with one account.
import { describe, expect, it } from 'vitest';
import { accountContradiction, resolveAccount, showsAccountAvatars, type AccountInputs } from '$lib/chats';
import type { FolderRule, ProfileView, SignInState } from '$lib/runtime/types';
import { chat, profile } from '$lib/testing';
import { TOKENS } from '$lib/palette';
import { ACCOUNT_COLORS, planLabel, suggestedKind, viewFromProfile } from './model';
import { matchesPattern, matchRule, normalizePattern, normalizePath, specificity } from './rules';

function view(id: string, signIn: SignInState = 'signedIn', removed = false): ProfileView {
  return { ...viewFromProfile(profile(id, id)), signIn, removed };
}

const work = view('work');
const home = view('home');
const side = view('side', 'signedOut');
const gone = view('gone', 'signedIn', true);
const VIEWS = [work, home, side, gone];
const project = { id: 'p1', path: 'C:\\src\\monolith' };
const rule = (pattern: string, profileId: string, warn = false): FolderRule => ({ pattern, profileId, warn });

function inputs(over: Partial<AccountInputs<ProfileView>> = {}): AccountInputs<ProfileView> {
  return {
    views: VIEWS,
    pick: null,
    project,
    projectDefaults: [],
    rules: [],
    chats: [],
    saved: null,
    ...over,
  };
}
const resolved = (over: Partial<AccountInputs<ProfileView>> = {}) => {
  const r = resolveAccount(inputs(over));
  return r ? [r.view.profile.id, r.reason.kind] : null;
};

describe('resolveAccount (profiles.md 3.2)', () => {
  const recent = [
    chat('old', 'p1', { profileId: 'home' }, 10),
    chat('new', 'p1', { profileId: 'work' }, 20),
    chat('other', 'p2', { profileId: 'side' }, 30),
    chat('archived', 'p1', { profileId: 'side', archived: true }, 40),
  ];
  const all = {
    pick: 'side',
    projectDefaults: [{ projectId: 'p1', profileId: 'home' }],
    rules: [rule('C:\\src\\**', 'work'), rule('C:\\src\\monolith\\**', 'side')],
    chats: recent,
    saved: 'home',
  };

  it('takes each step in order, each one over every later one', () => {
    // [inputs, account, reason]: every row keeps the later steps set and drops the earlier.
    const table: [Partial<AccountInputs<ProfileView>>, string, string][] = [
      [all, 'side', 'pick'],
      [{ ...all, pick: null }, 'home', 'project'],
      [{ ...all, pick: null, projectDefaults: [] }, 'side', 'rule'],
      [{ ...all, pick: null, projectDefaults: [], rules: [] }, 'work', 'recent'],
      [{ ...all, pick: null, projectDefaults: [], rules: [], chats: [] }, 'home', 'default'],
      [{ ...all, pick: null, projectDefaults: [], rules: [], chats: [], saved: null }, 'work', 'first'],
    ];
    for (const [over, account, reason] of table)
      expect(resolved(over), JSON.stringify(over)).toEqual([account, reason]);
  });

  it('names the rule it used: the longest folder, the first on a tie', () => {
    const r = resolveAccount(inputs({ rules: all.rules }));
    expect(r?.reason).toEqual({ kind: 'rule', rule: rule('C:\\src\\monolith\\**', 'side') });
    const longer = [
      rule('C:\\src\\*\\**', 'home'),
      rule('C:\\src\\m*\\**', 'work'),
      rule('C:\\*rc\\**', 'side'),
    ];
    expect(specificity('C:\\src\\m*\\**')).toBeGreaterThan(specificity('C:\\src\\*\\**'));
    expect(resolveAccount(inputs({ rules: longer }))?.view.profile.id).toBe('work');
    const tie = [rule('C:\\src\\*h\\**', 'home'), rule('C:\\src\\m*\\**', 'work')];
    expect(specificity('C:\\src\\*h\\**')).toBe(specificity('C:\\src\\m*\\**'));
    expect(resolveAccount(inputs({ rules: tie }))?.view.profile.id).toBe('home');
    expect(resolveAccount(inputs({ rules: [...tie].reverse() }))?.view.profile.id).toBe('work');
    expect(resolved({ rules: [rule('D:\\work\\**', 'side')] })).toEqual(['work', 'first']);
  });

  it('skips only removed accounts, at every step', () => {
    expect(resolved({ ...all, pick: 'gone' })).toEqual(['home', 'project']);
    expect(
      resolved({ ...all, pick: null, projectDefaults: [{ projectId: 'p1', profileId: 'gone' }] }),
    ).toEqual(['side', 'rule']);
    expect(
      resolved({ ...all, pick: null, projectDefaults: [], rules: [rule('C:\\src\\monolith\\**', 'gone')] }),
    ).toEqual(['work', 'recent']);
    expect(
      resolved({
        pick: null,
        chats: [chat('c', 'p1', { profileId: 'gone' }, 50)],
        saved: 'home',
      }),
    ).toEqual(['home', 'default']);
    expect(resolved({ saved: 'gone' })).toEqual(['work', 'first']);
    expect(resolved({ pick: 'nobody', saved: 'nobody' })).toEqual(['work', 'first']);
    expect(resolveAccount(inputs({ views: [gone] }))).toBeNull();
    expect(resolveAccount(inputs({ views: [] }))).toBeNull();
  });

  it('keeps a signed-out account chosen at every step, never falls over to another', () => {
    expect(resolved({ pick: 'side' })).toEqual(['side', 'pick']);
    expect(resolved({ projectDefaults: [{ projectId: 'p1', profileId: 'side' }] })).toEqual([
      'side',
      'project',
    ]);
    expect(resolved({ rules: [rule('C:\\src\\**', 'side')] })).toEqual(['side', 'rule']);
    expect(resolved({ chats: [chat('c', 'p1', { profileId: 'side' })] })).toEqual(['side', 'recent']);
    expect(resolved({ saved: 'side' })).toEqual(['side', 'default']);
    // Step 6 prefers a signed-in account, else the first one left.
    expect(resolved({ views: [side, work] })).toEqual(['work', 'first']);
    expect(resolved({ views: [side, gone] })).toEqual(['side', 'first']);
  });

  it('the project matters only through its own default, its folder and its chats', () => {
    expect(resolved({ ...all, pick: null, project: null })).toEqual(['home', 'default']);
    expect(resolved({ ...all, pick: null, project: { id: 'p2', path: 'D:\\elsewhere' } })).toEqual([
      'side',
      'recent',
    ]);
    // An archived chat is not the project's latest.
    expect(resolved({ chats: [recent[3] as never], saved: 'home' })).toEqual(['home', 'default']);
  });

  it('gives the same answer for any rate-limit, usage or running state (C5)', () => {
    const cases: Partial<AccountInputs<ProfileView>>[] = [
      {},
      { pick: 'home' },
      { saved: 'side' },
      { chats: recent },
      { rules: all.rules },
      { projectDefaults: all.projectDefaults },
    ];
    const noisy = (seed: number): AccountInputs<ProfileView> => {
      const views = VIEWS.map((v, i) => ({
        ...v,
        runningSessions: (seed * 7 + i) % 5,
        // Fields a usage-aware chooser would read: none of them exists in the inputs.
        rateLimits: [{ window: 'five_hour', utilization: ((seed + i) % 11) / 10, status: 'rejected' }],
        usage: { exhausted: seed % 2 === 0 },
      })) as ProfileView[];
      const chats = recent.map((c, i) => ({
        ...c,
        openInteractions: (seed + i) % 3,
        runningSubagents: seed % 4,
        session: { ...c.session, status: { state: seed % 2 === 0 ? 'failed' : 'working' } },
      })) as typeof recent;
      return { ...inputs(), views, chats };
    };
    for (const over of cases) {
      const base = resolveAccount({ ...noisy(0), ...over });
      for (let seed = 1; seed < 40; seed++) {
        const again = resolveAccount({ ...noisy(seed), ...over });
        expect([again?.view.profile.id, again?.reason.kind]).toEqual([
          base?.view.profile.id,
          base?.reason.kind,
        ]);
      }
    }
    // Nothing that measures usage is an input at all.
    const keys = Object.keys(inputs()).sort();
    expect(keys).toEqual(['chats', 'pick', 'project', 'projectDefaults', 'rules', 'saved', 'views']);
  });
});

describe('the contradiction line (profiles.md 3.2)', () => {
  it('shows for a pick against the project default or a "warn" rule, not otherwise', () => {
    const against = (over: Partial<AccountInputs<ProfileView>>) => {
      const c = accountContradiction(inputs(over));
      return c ? [c.picked.profile.id, c.expected.profile.id, c.reason.kind] : null;
    };
    const projectDefaults = [{ projectId: 'p1', profileId: 'work' }];
    expect(against({ pick: 'home', projectDefaults })).toEqual(['home', 'work', 'project']);
    expect(against({ pick: 'work', projectDefaults })).toBeNull();
    expect(against({ pick: null, projectDefaults })).toBeNull();
    expect(against({ pick: 'home', rules: [rule('C:\\src\\**', 'work', true)] })).toEqual([
      'home',
      'work',
      'rule',
    ]);
    expect(against({ pick: 'home', rules: [rule('C:\\src\\**', 'work', false)] })).toBeNull();
    // The project's own default overrides a rule.
    expect(
      against({
        pick: 'home',
        projectDefaults: [{ projectId: 'p1', profileId: 'home' }],
        rules: [rule('C:\\src\\**', 'work', true)],
      }),
    ).toBeNull();
    // A pick against the latest chat or the global default is just a pick.
    expect(
      against({ pick: 'home', saved: 'work', chats: [chat('c', 'p1', { profileId: 'work' })] }),
    ).toBeNull();
  });
});

describe('folder-rule patterns (as accounts.rs `normalize_pattern`)', () => {
  it('normalizes and refuses the same patterns as the core', () => {
    const ok = (raw: string) => {
      const n = normalizePattern(raw);
      return 'pattern' in n ? n.pattern : n.problem;
    };
    expect(ok('  d:\\Work\\**  ')).toBe('D:\\Work\\**');
    expect(ok('d:/work/*/src/')).toBe('D:\\work\\*\\src');
    expect(ok('D:\\')).toBe('D:\\');
    expect(ok('D:')).toBe('D:\\');
    expect(ok('\\\\server\\share\\team-*\\**')).toBe('\\\\server\\share\\team-*\\**');
    expect(ok('   ')).toBe('empty');
    expect(ok('work\\**')).toBe('notAbsolute');
    expect(ok('\\work')).toBe('notAbsolute');
    expect(ok('DD:\\x')).toBe('notAbsolute');
    expect(ok('D:work')).toBe('notAbsolute');
    expect(ok('\\\\server')).toBe('notAbsolute');
    expect(ok('\\\\*\\share\\x')).toBe('wildcardRoot');
    expect(ok('D:\\a\\\\b')).toBe('badSegment');
    expect(ok('D:\\a\\..\\b')).toBe('badSegment');
    expect(ok('D:\\a?b')).toBe('badCharacter');
    expect(ok('D:\\a\u0007')).toBe('badCharacter');
    expect(ok('D:\\a\\b:c')).toBe('badCharacter');
    expect(ok('D:\\a**')).toBe('badGlobstar');
    expect(ok(`D:\\${'a'.repeat(260)}`)).toBe('tooLong');
  });

  it('matches folders without case, `*` within a name and `**` across folders', () => {
    expect(matchesPattern('C:\\src\\monolith', 'C:\\src\\**')).toBe(true);
    expect(matchesPattern('C:\\src', 'C:\\src\\**')).toBe(true);
    expect(matchesPattern('c:\\SRC\\Monolith\\apps', 'C:\\src\\monolith\\**')).toBe(true);
    expect(matchesPattern('C:\\srcx\\a', 'C:\\src\\**')).toBe(false);
    expect(matchesPattern('C:\\src\\client-a\\web', 'C:\\src\\client-*\\**')).toBe(true);
    expect(matchesPattern('C:\\src\\client-a\\web', 'C:\\src\\client-*')).toBe(false);
    expect(matchesPattern('C:\\src\\a\\b\\tests', 'C:\\src\\**\\tests')).toBe(true);
    expect(matchesPattern('C:\\src\\tests', 'C:\\src\\**\\tests')).toBe(true);
    expect(matchesPattern('C:\\src\\monolith', 'C:\\src\\monolith')).toBe(true);
    expect(matchesPattern('C:\\src\\monolith\\x', 'C:\\src\\monolith')).toBe(false);
    expect(matchesPattern('\\\\?\\C:\\src\\x', 'C:\\src\\**')).toBe(true);
    expect(matchesPattern('\\\\nas\\team\\proj', '\\\\NAS\\team\\**')).toBe(true);
    expect(matchesPattern('D:\\src\\x', 'C:\\src\\**')).toBe(false);
    expect(matchesPattern('C:\\a.b\\c', 'C:\\a.b\\*')).toBe(true);
    expect(matchesPattern('C:\\axb\\c', 'C:\\a.b\\*')).toBe(false);
    expect(matchesPattern('C:\\src\\x', 'not a pattern')).toBe(false);
    expect(normalizePath('C:\\src\\x\\')).toBe('C:\\src\\x');
    expect(normalizePath('C:')).toBe('C:\\');
  });

  it('picks the longest literal pattern', () => {
    const rules = [rule('C:\\**', 'a'), rule('C:\\src\\**', 'b'), rule('C:\\src\\monolith\\**', 'c')];
    expect(matchRule('C:\\src\\monolith\\apps', rules)?.profileId).toBe('c');
    expect(matchRule('C:\\src\\other', rules)?.profileId).toBe('b');
    expect(matchRule('C:\\tmp', rules)?.profileId).toBe('a');
    expect(matchRule('D:\\tmp', rules)).toBeNull();
  });
});

describe('sidebar avatars (profiles.md 3.7)', () => {
  it('hide while one account is in sight', () => {
    expect(showsAccountAvatars([work], [chat('a', 'p1', { profileId: 'work' })])).toBe(false);
    expect(showsAccountAvatars([work, gone], [])).toBe(false);
    expect(showsAccountAvatars([work], [])).toBe(false);
    expect(showsAccountAvatars([work, home], [])).toBe(true);
    // A chat of a removed account still names its account.
    expect(showsAccountAvatars([work], [chat('a', 'p1', { profileId: 'gone' })])).toBe(true);
    expect(showsAccountAvatars([work], [chat('a', 'p1', { profileId: 'gone', archived: true })])).toBe(false);
  });
});

/** The hue (0-360) and saturation (0-1) of a #rrggbb colour. */
function hsl(hex: string): { h: number; s: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s };
}

describe('account colours and plans (T8, T12)', () => {
  it('keep every chromatic swatch away from the state hues', () => {
    // Needs-you amber, done green and error red, as the marks of both themes draw them.
    const states = [TOKENS.dark, TOKENS.light]
      .flatMap((t) => [t['attention-fill'], t['ok-fill'], t['error-fill']])
      .map((c) => hsl(c).h);
    const distance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    expect(ACCOUNT_COLORS).toHaveLength(8);
    expect(new Set(ACCOUNT_COLORS).size).toBe(8);
    for (const color of ACCOUNT_COLORS) {
      const { h, s } = hsl(color);
      if (s < 0.15) continue; // slate has no hue to confuse
      for (const state of states)
        expect(distance(h, state), `${color} vs ${state}`).toBeGreaterThanOrEqual(20);
    }
    // Codex accounts take it first.
    expect(ACCOUNT_COLORS).toContain('#3d4450');
  });

  it('shows the plan as people say it and only suggests a kind', () => {
    expect(planLabel('max')).toBe('Max');
    expect(planLabel('team')).toBe('Team');
    expect(planLabel('enterprise')).toBe('Enterprise');
    expect(planLabel('team_premium')).toBe('Team premium');
    expect(planLabel(null)).toBeNull();
    expect(suggestedKind('pro')).toBe('personal');
    expect(suggestedKind('max')).toBe('personal');
    // F3: the words of a display name ("Claude Max 20x" arrives as max_20x).
    expect(planLabel('max_20x')).toBe('Max 20x');
    expect(suggestedKind('max_20x')).toBe('personal');
    expect(suggestedKind('team_premium')).toBe('organization');
    expect(suggestedKind('team')).toBe('organization');
    expect(suggestedKind('enterprise')).toBe('organization');
    expect(suggestedKind('something_new')).toBeNull();
    expect(suggestedKind(null)).toBeNull();
  });
});
