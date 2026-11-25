// The chat's options as the CLI reports them (chat-structured.md 2): model and mode
// changes, the model catalog, and effort and Ultracode.

import type { EffectiveSettings, Effort, ModelInfo } from '$lib/runtime/types';
import { effectiveOf, isEffort, modelsOf } from '../models';
import { str, strings } from './read';
import type { EventParsers } from './registry';

export type OptionsEvent =
  /** `applied`: the running CLI took it (`now`) or it waits for the next start; null when the
   * CLI itself reported it. */
  | { type: 'modelChanged'; model: string | null; applied: 'now' | 'nextStart' | null }
  /** `requested`: the user's pick (the runtime's record of it), not the CLI's own change. */
  | {
      type: 'modeChanged';
      permissionMode: string | null;
      applied: 'now' | 'nextStart' | null;
      requested: boolean;
    }
  | { type: 'models'; models: ModelInfo[] }
  /** `sources`: the layers the CLI reads settings from (`account`, `project`, `local`, …). */
  | { type: 'settingsReported'; effective: EffectiveSettings; sources: string[] }
  /** The chat's Folders changed (the whole list; W2-06). */
  | { type: 'folders'; folders: string[] }
  | {
      type: 'effortChanged';
      effort: Effort | null;
      ultracode: boolean;
      applied: 'now' | 'nextStart';
      effective: EffectiveSettings | null;
    };

const appliedOf = (v: unknown): 'now' | 'nextStart' | null =>
  v === 'now' ? 'now' : v === 'nextStart' ? 'nextStart' : null;

export const optionParsers: EventParsers<OptionsEvent> = {
  modelChanged: ({ p, base }) => ({
    ...base,
    type: 'modelChanged',
    model: str(p.model),
    applied: appliedOf(p.applied),
  }),
  permissionModeChanged: ({ p, base }) => ({
    ...base,
    type: 'modeChanged',
    permissionMode: str(p.permissionMode),
    applied: appliedOf(p.applied),
    requested: p.requested === true,
  }),
  modelsChanged: ({ p, base }) => ({ ...base, type: 'models', models: modelsOf(p.models) }),
  foldersChanged: ({ p, base }) => ({
    ...base,
    type: 'folders',
    folders: Array.isArray(p.folders) ? p.folders.filter((d): d is string => typeof d === 'string') : [],
  }),
  settingsReported: ({ p, base }) => {
    const effective = effectiveOf(p);
    return effective ? { ...base, type: 'settingsReported', effective, sources: strings(p.sources) } : null;
  },
  effortChanged: ({ p, base }) => ({
    ...base,
    type: 'effortChanged',
    effort: isEffort(p.effort) ? p.effort : null,
    ultracode: p.ultracode === true,
    applied: p.applied === 'now' ? 'now' : 'nextStart',
    effective: effectiveOf(p.effective),
  }),
};
