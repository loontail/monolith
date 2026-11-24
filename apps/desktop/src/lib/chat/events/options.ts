// The chat's options as the CLI reports them (chat-structured.md 2): model and mode
// changes, the model catalog, and effort and Ultracode.

import type { EffectiveSettings, Effort, ModelInfo } from '$lib/runtime/types';
import { effectiveOf, isEffort, modelsOf } from '../models';
import { str } from './read';
import type { EventParsers } from './registry';

export type OptionsEvent =
  | { type: 'modelChanged'; model: string | null }
  | { type: 'modeChanged'; permissionMode: string | null }
  | { type: 'models'; models: ModelInfo[] }
  | { type: 'settingsReported'; effective: EffectiveSettings }
  /** The chat's Folders changed (the whole list; W2-06). */
  | { type: 'folders'; folders: string[] }
  | {
      type: 'effortChanged';
      effort: Effort | null;
      ultracode: boolean;
      applied: 'now' | 'nextStart';
      effective: EffectiveSettings | null;
    };

export const optionParsers: EventParsers<OptionsEvent> = {
  modelChanged: ({ p, base }) => ({ ...base, type: 'modelChanged', model: str(p.model) }),
  permissionModeChanged: ({ p, base }) => ({
    ...base,
    type: 'modeChanged',
    permissionMode: str(p.permissionMode),
  }),
  modelsChanged: ({ p, base }) => ({ ...base, type: 'models', models: modelsOf(p.models) }),
  foldersChanged: ({ p, base }) => ({
    ...base,
    type: 'folders',
    folders: Array.isArray(p.folders) ? p.folders.filter((d): d is string => typeof d === 'string') : [],
  }),
  settingsReported: ({ p, base }) => {
    const effective = effectiveOf(p);
    return effective ? { ...base, type: 'settingsReported', effective } : null;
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
