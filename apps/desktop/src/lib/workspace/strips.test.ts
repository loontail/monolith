// The strip under a file's header: the first of the table that applies, in its order.

import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import type { FileMode } from '$lib/layout/strip';
import { fileStrip, type FileStripModel, type StripState } from './strips';

const CALM: StripState = {
  status: 'ready',
  isDirty: false,
  conflict: null,
  deleted: false,
  askOverwrite: false,
  saveError: null,
  restored: false,
  lossy: false,
  access: 'writable',
  comparing: false,
  encoding: 'windows-1251',
  tried: null,
  readOnlyRoot: false,
  fileRoot: false,
  defaultApp: true,
  mode: 'edit',
};
const strip = (more: Partial<StripState>): FileStripModel | null => fileStrip({ ...CALM, ...more });

/** The strips' table. */
const TABLE: readonly [Partial<StripState>, Partial<FileStripModel>][] = [
  [
    { conflict: 'changed', isDirty: true },
    { id: 'changed', tone: 'attention', actions: ['compare', 'takeDisk', 'keepMine'] },
  ],
  [{ conflict: 'deleted' }, { id: 'deleted', tone: 'attention', actions: ['closeTab', 'saveAgain'] }],
  [{ askOverwrite: true }, { id: 'readOnly', tone: 'attention', actions: ['notNow', 'overwrite'] }],
  [{ saveError: 'inUse' }, { id: 'notSaved', tone: 'error', actions: ['retry'] }],
  [
    { restored: true, isDirty: true },
    { id: 'restored', tone: null, text: 'file.strip.restored', actions: ['discard', 'save'] },
  ],
  [{ lossy: true }, { id: 'lossy', tone: null, actions: ['reopen'] }],
  [{ access: 'guarded' }, { id: 'guarded', tone: null, text: 'file.strip.guarded', actions: [] }],
  [{ access: 'viewOnly' }, { id: 'managed', actions: ['reveal'] }],
  [{ access: 'linked' }, { id: 'linked', tone: null, actions: ['reveal'] }],
  [{ access: 'readOnlyRoot' }, { id: 'root', tone: null, actions: [] }],
  [{ status: 'tooLarge' }, { id: 'large', tone: null, actions: ['openDefault'] }],
  [
    { server: { kind: 'stopped', name: 'rust-analyzer' } },
    { id: 'serverStopped', tone: null, params: { server: 'rust-analyzer' }, actions: ['output', 'restart'] },
  ],
  [{ server: { kind: 'untrusted' } }, { id: 'untrusted', tone: null, actions: ['trust'] }],
  [
    { server: { kind: 'review', name: 'rust-analyzer' } },
    { id: 'review', tone: null, params: { server: 'rust-analyzer' }, actions: ['review'] },
  ],
];

describe('the strip', () => {
  it('is none over a file with nothing to say', () => {
    expect(strip({})).toBeNull();
    // A read-only attribute asks at the save, not before.
    expect(strip({ access: 'readOnlyAttribute' })).toBeNull();
    for (const status of ['loading', 'failed', 'gone', 'refused', 'binary'] as const)
      expect(strip({ status }), status).toBeNull();
  });

  it('says each thing of the table', () => {
    for (const [state, model] of TABLE) expect(strip(state)).toMatchObject(model);
    expect(strip({ readOnlyRoot: true })?.id).toBe('root');
    // A root that is one file (a picked file, the app's licences) says so of the file.
    expect(strip({ readOnlyRoot: true })?.text).toBe('file.strip.root');
    expect(strip({ readOnlyRoot: true, fileRoot: true })).toMatchObject({
      id: 'root',
      text: 'file.strip.rootFile',
      actions: [],
    });
    expect(strip({ deleted: true })?.id).toBe('deleted');
    expect(strip({ conflict: 'changed', comparing: true })?.actions[0]).toBe('back');
    // A program or a script over 20 MB is never handed to its default app.
    expect(strip({ status: 'tooLarge', defaultApp: false })).toMatchObject({ id: 'large', actions: [] });
  });

  it('is the first that applies', () => {
    // One language server state at a time: the first of them is the one that matters here.
    const both = TABLE.filter(([s]) => s.status === undefined).filter(
      ([s], i, all) => s.server === undefined || all.findIndex(([o]) => o.server !== undefined) === i,
    );
    for (let i = 0; i + 1 < both.length; i++) {
      const [first, model] = both[i] as (typeof TABLE)[number];
      const later = Object.assign({}, ...both.slice(i + 1).map(([s]) => s)) as Partial<StripState>;
      const state = { ...later, ...first };
      expect(strip(state)?.id).toBe(model.id);
    }
  });

  it('says why a save failed', () => {
    expect(strip({ saveError: 'lossy' })).toMatchObject({
      reason: 'file.reason.lossy',
      params: { encoding: 'windows-1251' },
    });
    expect(strip({ saveError: 'somethingElse' })?.reason).toBe('file.reason.other');
    // A Save with that failed names the encoding it tried, not the one the file is still in.
    expect(strip({ saveError: 'lossy', tried: 'Shift_JIS' })?.params).toEqual({ encoding: 'Shift_JIS' });
  });

  it('of the other views is about what they do not show', () => {
    const others: FileMode[] = ['preview', 'diff', 'history'];
    for (const mode of others) {
      expect(strip({ mode, isDirty: true }), mode).toMatchObject({ id: 'unsaved', actions: ['save'] });
      // Why it cannot be written matters where it is written.
      for (const [state] of TABLE.slice(5)) expect(strip({ ...state, mode }), mode).toBeNull();
      // What is at stake shows everywhere.
      for (const [state, model] of TABLE.slice(0, 5))
        expect(strip({ ...state, mode, isDirty: true })?.id).toBe(model.id);
    }
  });

  it('of edits from last time goes once they are saved or discarded', () => {
    expect(strip({ restored: true, isDirty: false })).toBeNull();
    // A guarded file whose edits came back says so first: they wait for the user either way.
    expect(strip({ restored: true, isDirty: true, access: 'guarded' })?.id).toBe('restored');
  });

  it('of the language server shows only in Edit, below what keeps the file from being written', () => {
    const stopped: Partial<StripState> = { server: { kind: 'stopped', name: 'gopls' } };
    for (const mode of ['preview', 'diff', 'history'] as const)
      expect(strip({ ...stopped, mode })).toBeNull();
    // Blame is the editor too.
    expect(strip({ ...stopped, mode: 'blame' })?.id).toBe('serverStopped');
    expect(strip({ ...stopped, access: 'linked' })?.id).toBe('linked');
    expect(strip({ ...stopped, lossy: true })?.id).toBe('lossy');
    expect(strip({ server: null })).toBeNull();
  });

  it('has words for everything it says and does', () => {
    const all = [...TABLE.map(([s]) => strip(s)), strip({ mode: 'diff', isDirty: true })];
    for (const model of all) {
      expect(model && en[model.text]).toBeTruthy();
      for (const action of model?.actions ?? []) expect(en[`file.do.${action}`], action).toBeTruthy();
    }
  });
});
