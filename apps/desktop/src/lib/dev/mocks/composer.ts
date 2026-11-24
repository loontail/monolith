// DEV ONLY. The composer's chips in the dev mocks: the CLI's model catalog, and model, mode
// and effort changes.

import { BYPASS_MODE, type Applied, type ModelInfo, type SettingsApplied } from '$lib/runtime/types';
import { bypassRefusal } from './bypass';
import { fail, ok, wait, type MockArea } from './registry';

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

/** The model id a catalog value runs as. */
export const resolved = (model: string | null): string =>
  MOCK_MODELS.find((m) => m.value === (model ?? 'default'))?.resolvedModel ?? model ?? 'claude-opus-5-5';

export const composer: MockArea = {
  flags: {
    'no-catalog': 'the CLI reports no model catalog',
    'action-error': 'model and mode changes fail',
  },
  runtime: (world) => {
    const catalogFor = (profileId: string): ModelInfo[] =>
      world.flags.has('no-catalog') || world.viewOf(profileId)?.signIn !== 'signedIn' ? [] : MOCK_MODELS;
    return {
      profiles: {
        models: async (profileId) => {
          await wait(80);
          return ok(catalogFor(profileId));
        },
      },
      sessions: {
        setModel: async (sessionId, model) => {
          await wait(150);
          if (world.flags.has('action-error'))
            return fail('controlRequestRefused', 'The CLI refused to change the model.');
          const s = world.sessions.get(sessionId);
          if (s) s.options = { ...s.options, model };
          if (s?.running) s.emit('modelChanged', { model: resolved(model), applied: 'now' });
          return ok<Applied>(s?.running ? 'now' : 'nextStart');
        },
        setPermissionMode: async (sessionId, mode) => {
          await wait(150);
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
            // A process started before the opt-in takes it at the restart of the next message.
            if (s.running && !s.bypassFlag) {
              s.options = { ...s.options, permissionMode: mode };
              return ok<Applied>('nextStart');
            }
          } else if (s) s.chat.bypass = false;
          if (s) s.options = { ...s.options, permissionMode: mode };
          if (s?.running) s.emit('permissionModeChanged', { permissionMode: mode, applied: 'now' });
          return ok<Applied>(s?.running ? 'now' : 'nextStart');
        },
        applySettings: async (sessionId, settings) => {
          await wait(150);
          if (world.flags.has('action-error'))
            return fail('settingsRefused', 'The CLI refused the effort change.');
          const s = world.sessions.get(sessionId);
          if (!s) return fail('notFound', 'No such chat.', 'notFound');
          s.options = { ...s.options, effort: settings.effort, ultracode: settings.ultracode };
          const now = s.running;
          const effective = now
            ? { effort: settings.effort ?? 'medium', ultracode: settings.ultracode }
            : null;
          s.emit('effortChanged', {
            effort: settings.effort,
            ultracode: settings.ultracode,
            applied: now ? 'now' : 'nextStart',
            ...(effective ? { effective } : {}),
          });
          return ok<SettingsApplied>({ applied: now ? 'now' : 'nextStart', effective });
        },
      },
    };
  },
};
