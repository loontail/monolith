// DEV ONLY. The composer's chips in the dev mocks: the CLI's model catalog, and model, mode
// and effort changes.

import { BYPASS_MODE, type ApplyOutcome, type ModelInfo, type SettingsApplied } from '$lib/runtime/types';
import { bypassRefusal, quiet, restartForBypass } from './bypass';
import { fail, later, ok, wait, type MockArea } from './registry';

const ALL_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** The model catalog the CLI's `initialize` reports (as the runtime cleaned it). */
export const MOCK_MODELS: ModelInfo[] = [
  {
    value: 'default',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Default (recommended)',
    description: 'Opus 5.5 · Most capable for complex work',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: true,
    supportsAutoMode: true,
  },
  {
    value: 'fable',
    resolvedModel: 'claude-fable-5-2',
    displayName: 'Fable 5.2',
    description: 'For the hardest, longest-running tasks · may use usage credits',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: true,
    supportsAutoMode: true,
  },
  {
    value: 'opus',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Opus 5.5',
    description: 'Complex reasoning and long tasks',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: true,
    supportsAutoMode: true,
  },
  {
    value: 'sonnet',
    resolvedModel: 'claude-sonnet-5-5',
    displayName: 'Sonnet 5.5',
    description: 'Everyday coding',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: false,
    supportsAutoMode: true,
  },
  {
    value: 'haiku',
    resolvedModel: 'claude-haiku-5-5',
    displayName: 'Haiku 5.5',
    description: 'Quick, simple tasks',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high'],
    supportsAdaptiveThinking: true,
    supportsFastMode: false,
    supportsAutoMode: false,
  },
];

/** The newest models alone: `many-models` lists the earlier versions after them, as the CLI does. */
const NEWEST = MOCK_MODELS.length;

/** The earlier versions the CLI lists after the newest (2.1.331's catalog). */
const EARLIER: [
  value: string,
  name: string,
  description: string,
  levels: ModelInfo['supportedEffortLevels'],
][] = [
  [
    'claude-fable-5-1',
    'Fable 5.1',
    'Most capable for your hardest and longest-running tasks',
    [...ALL_LEVELS],
  ],
  ['claude-haiku-4-5-20251001', 'Haiku 4.5', 'Fastest for quick answers', []],
  ['claude-sonnet-5', 'Sonnet 5', 'Efficient for routine tasks', [...ALL_LEVELS]],
  ['claude-opus-5', 'Opus 5', 'Best for everyday, complex tasks', [...ALL_LEVELS]],
  ['claude-fable-5', 'Fable 5', 'Most capable for your hardest and longest-running tasks', [...ALL_LEVELS]],
  ['claude-opus-4-8', 'Opus 4.8', 'Best for everyday, complex tasks', [...ALL_LEVELS]],
  ['claude-opus-4-7', 'Opus 4.7', 'Best for everyday, complex tasks', [...ALL_LEVELS]],
  ['claude-opus-4-6', 'Opus 4.6', 'Best for everyday, complex tasks', ['low', 'medium', 'high', 'max']],
  ['claude-sonnet-4-6', 'Sonnet 4.6', 'Efficient for routine tasks', ['low', 'medium', 'high', 'max']],
];

/** The catalog as the flags have it: the earlier versions too with `many-models`. */
function listEarlier(on: boolean): void {
  MOCK_MODELS.splice(NEWEST);
  if (!on) return;
  for (const [value, displayName, description, levels] of EARLIER)
    MOCK_MODELS.push({
      value,
      resolvedModel: value,
      displayName,
      description,
      supportsEffort: levels.length > 0,
      supportedEffortLevels: levels,
      supportsAdaptiveThinking: true,
      supportsFastMode: false,
      supportsAutoMode: levels.length > 0,
    });
}

/** The model id a catalog value runs as. */
export const resolved = (model: string | null): string =>
  MOCK_MODELS.find((m) => m.value === (model ?? 'default'))?.resolvedModel ?? model ?? 'claude-opus-5-5';

export const composer: MockArea = {
  flags: {
    'no-catalog': 'the CLI reports no model catalog',
    'action-error': 'model and mode changes fail',
    'no-ultracode': 'the running model has no Ultracode: a pick of it stays off (V1 F8)',
    'slow-options': 'model, mode and effort changes take 6 s to answer (the chip spinner)',
    'stored-options': 'chats store Fable, Plan and effort High (the chips after an app restart)',
    'runtime-files': 'the running chat reports that its runtime files changed (the BT-05 banner)',
    'internal-error': 'the running chat reports an internal error (the BT-05 banner)',
    unlisted:
      'with ref: Claude Client has no chat, as an account just linked: no catalog is kept, its model menu asks its CLI',
    'many-models': 'the catalog lists the earlier versions after the newest, as the CLI does (14 models)',
  },
  reference: (world) => {
    if (world.flags.has('unlisted')) world.chats = world.chats.filter((c) => c.profileId !== 'refclient');
  },
  afterAttach: (world, s) => {
    if (!s.running) return;
    if (world.flags.has('runtime-files'))
      later(300, () =>
        s.emit('warning', {
          code: 'runtimeFilesChanged',
          files: ['settings.json'],
          message:
            "Monolith's files for this chat were changed while it ran. Its requests are now denied; stop the chat to be safe.",
        }),
      );
    if (world.flags.has('internal-error'))
      later(300, () =>
        s.emit('warning', {
          code: 'internalError',
          message: 'Monolith hit an internal error in this chat; stop it and start a new one.',
        }),
      );
  },
  init: (world) => {
    listEarlier(world.flags.has('many-models'));
    if (!world.flags.has('stored-options')) return;
    for (const chat of world.chats)
      world.session(chat).options = {
        model: 'fable',
        permissionMode: 'plan',
        effort: 'high',
        ultracode: false,
      };
  },
  runtime: (world) => {
    /** Accounts whose catalog a models probe named in this run. */
    const checked = new Set<string>();
    const signedIn = (profileId: string) => world.viewOf(profileId)?.signIn === 'signedIn';
    // As the runtime keeps it: from the start of a chat of the account, or a probe; none before
    // (an account just linked, one no chat ran in).
    const catalogFor = (profileId: string): ModelInfo[] =>
      world.flags.has('no-catalog') ||
      !signedIn(profileId) ||
      !(checked.has(profileId) || world.chats.some((c) => c.profileId === profileId))
        ? []
        : MOCK_MODELS;
    const pace = () => wait(world.flags.has('slow-options') ? 6000 : 150);
    return {
      profiles: {
        models: async (profileId) => {
          await wait(80);
          return ok(catalogFor(profileId));
        },
        // A kept catalog as it is; else a process of the account's own names it (a launch's
        // refusals, or none named).
        checkModels: async (profileId) => {
          const kept = catalogFor(profileId);
          if (kept.length > 0) return ok(kept);
          await wait(world.flags.has('slow-options') ? 6000 : 1200);
          if (!signedIn(profileId)) return fail('notSignedIn', 'the profile is not signed in; sign in first');
          if (world.flags.has('no-catalog')) return fail('refused', 'Claude Code did not name its models');
          checked.add(profileId);
          return ok(MOCK_MODELS);
        },
      },
      sessions: {
        options: async (sessionId) => {
          await wait(40);
          const s = world.sessions.get(sessionId);
          return s ? ok({ ...s.options }) : fail('notFound', 'No such chat.', 'notFound');
        },
        setModel: async (sessionId, model) => {
          await pace();
          if (world.flags.has('action-error'))
            return fail('controlRequestRefused', 'The CLI refused to change the model.');
          const s = world.sessions.get(sessionId);
          if (s) s.options = { ...s.options, model };
          if (s?.running) s.emit('modelChanged', { model: resolved(model), applied: 'now' });
          return ok<ApplyOutcome>({
            applied: s?.running ? 'now' : 'nextStart',
            options: s ? { ...s.options } : null,
          });
        },
        setPermissionMode: async (sessionId, mode) => {
          await pace();
          if (world.flags.has('action-error'))
            return fail('controlRequestRefused', 'The mode change was refused.');
          const s = world.sessions.get(sessionId);
          const model = MOCK_MODELS.find((m) => m.value === (s?.options.model ?? 'default'));
          if (mode === 'auto' && s?.running && model && !model.supportsAutoMode)
            return fail(
              'modeRefused',
              'Cannot set permission mode to auto: auto mode unavailable for this model',
            );
          if (mode === BYPASS_MODE && s) {
            const refused = bypassRefusal(world, s, 'pick');
            if (refused) return refused;
            s.chat.bypass = true;
            // A process started before the opt-in restarts on this click while it is quiet; one at
            // work once its work is done.
            if (s.running && !s.bypassFlag) {
              s.options = { ...s.options, permissionMode: mode };
              if (!quiet(s)) {
                s.afterWork = () => restartForBypass(s);
                return ok<ApplyOutcome>({ applied: 'nextStart', options: { ...s.options } });
              }
              restartForBypass(s);
            }
          } else if (s) s.chat.bypass = false;
          if (s) s.options = { ...s.options, permissionMode: mode };
          if (s?.running)
            s.emit('permissionModeChanged', { permissionMode: mode, applied: 'now', requested: true });
          return ok<ApplyOutcome>({
            applied: s?.running ? 'now' : 'nextStart',
            options: s ? { ...s.options } : null,
          });
        },
        applySettings: async (sessionId, settings) => {
          await pace();
          if (world.flags.has('action-error'))
            return fail('settingsRefused', 'The CLI refused the effort change.');
          const s = world.sessions.get(sessionId);
          if (!s) return fail('notFound', 'No such chat.', 'notFound');
          s.options = { ...s.options, effort: settings.effort, ultracode: settings.ultracode };
          const now = s.running;
          const effective = now
            ? {
                effort: settings.effort ?? 'medium',
                ultracode: settings.ultracode && !world.flags.has('no-ultracode'),
                ultracodeAvailable: !world.flags.has('no-ultracode'),
              }
            : null;
          s.emit('effortChanged', {
            effort: settings.effort,
            ultracode: settings.ultracode,
            applied: now ? 'now' : 'nextStart',
            ...(effective ? { effective } : {}),
          });
          return ok<SettingsApplied>({
            applied: now ? 'now' : 'nextStart',
            effective,
            options: { ...s.options },
          });
        },
      },
    };
  },
};
