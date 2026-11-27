import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { InteractionOption, InteractionRequest } from '$lib/runtime/types';
import { diffCounts, diffLines, editDiffs, foldContext, splitLines } from './diff';
import {
  answerFor,
  cardHeadline,
  cardKind,
  isAnswerable,
  cannotAnswer,
  optionGroups,
  permissionPayload,
  planText,
  scopeView,
  toolSummary,
} from './model';
import { fieldError, formModel, initialValues, toFormValues, validate } from './schemaForm';

const opt = (
  id: string,
  kind: InteractionOption['kind'],
  scope: string | null = null,
): InteractionOption => ({
  id,
  label: `Label of ${id}`,
  kind,
  scope,
  detail: null,
  scopes: [],
});

const req = (extra: Partial<InteractionRequest> = {}): InteractionRequest => ({
  id: 'r1',
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Bash',
  payload: { toolName: 'Bash', toolInput: { command: 'ls' } },
  options: [],
  form: null,
  expiresAt: null,
  ...extra,
});

describe('card options (brief 8.4)', () => {
  const options = [
    opt('allow-once', 'allowOnce'),
    opt('always-0', 'allowAlways', 'localSettings'),
    opt('always-1', 'allowAlways', 'projectSettings'),
    opt('always-2', 'allowSession', 'session'),
    opt('always-3', 'allowAlways', 'someNewScope'),
    opt('deny', 'deny'),
  ];

  it('renders exactly the given options, in order, split into main and always', () => {
    const groups = optionGroups(req({ options }));
    expect(groups.main.map((o) => o.option.id)).toEqual(['allow-once', 'deny']);
    expect(groups.always.map((o) => o.option.id)).toEqual(['always-0', 'always-1', 'always-2', 'always-3']);
    // Labels pass through untouched.
    expect(groups.always[0]?.option.label).toBe('Label of always-0');
    const total = groups.main.length + groups.always.length;
    expect(total).toBe(options.length);
  });

  it('names every scope exactly and shows unknown ones verbatim', () => {
    expect(scopeView('session')?.label).toBe('card.scope.session');
    expect(scopeView('localSettings')?.label).toBe('card.scope.localSettings');
    expect(scopeView('projectSettings')).toEqual({
      raw: 'projectSettings',
      label: 'card.scope.projectSettings',
      shared: true,
    });
    expect(scopeView('userSettings')?.label).toBe('card.scope.userSettings');
    expect(scopeView('someNewScope')).toEqual({ raw: 'someNewScope', label: null, shared: false });
    expect(scopeView(null)).toBeNull();
  });

  it('gives only the first allow-once the primary look; deny is danger', () => {
    const groups = optionGroups(req({ options: [...options, opt('allow-twice', 'allowOnce')] }));
    expect(groups.main.map((o) => o.tone)).toEqual(['primary', 'danger', 'outline']);
  });

  it('builds the answer only for the clicked option', () => {
    const { main, always } = optionGroups(req({ options }));
    const deny = main.find((o) => o.option.id === 'deny');
    const allow = main.find((o) => o.option.id === 'allow-once');
    const shared = always.find((o) => o.option.id === 'always-1');
    if (!deny || !allow || !shared) throw new Error('missing option');
    expect(answerFor(deny, null, '  not now  ')).toEqual({
      optionId: 'deny',
      formValues: null,
      message: 'not now',
      destination: null,
      interrupt: false,
    });
    expect(answerFor(deny, null, '   ')).toEqual({
      optionId: 'deny',
      formValues: null,
      message: null,
      destination: null,
      interrupt: false,
    });
    // An allow never carries the deny message.
    expect(answerFor(allow, null, 'text')).toEqual({
      optionId: 'allow-once',
      formValues: null,
      message: null,
      destination: null,
      interrupt: false,
    });
    expect(answerFor(shared, null, '')).toEqual({
      optionId: 'always-1',
      formValues: null,
      message: null,
      destination: null,
      interrupt: false,
    });
  });

  it('sends form values only with the form option', () => {
    const request = req({
      kind: { type: 'question' },
      options: [opt('submit', 'allowOnce'), opt('decline', 'deny')],
      form: { type: 'object', properties: {} },
    });
    const { main } = optionGroups(request);
    const [submit, decline] = main;
    if (!submit || !decline) throw new Error('missing option');
    expect(answerFor(submit, { q0: 'A' }, 'x')).toEqual({
      optionId: 'submit',
      formValues: { q0: 'A' },
      message: null,
      destination: null,
      interrupt: false,
    });
    expect(answerFor(decline, { q0: 'A' }, 'my own words')).toEqual({
      optionId: 'decline',
      formValues: null,
      message: 'my own words',
      destination: null,
      interrupt: false,
    });
  });

  it('is answerable only while open and not past its expiry', () => {
    expect(isAnswerable('open', null, 5)).toBe(true);
    expect(isAnswerable('open', 10, 5)).toBe(true);
    expect(isAnswerable('open', 10, 10)).toBe(false);
    for (const status of ['sending', 'answered', 'closed', 'expired', 'sessionEnded'] as const)
      expect(isAnswerable(status, null, 0), status).toBe(false);
  });

  it('maps kinds; unknown ones and cards without options cannot be answered here', () => {
    expect(cardKind({ type: 'planApproval' })).toBe('plan');
    expect(cardKind({ type: 'other', value: 'x' })).toBe('other');
    expect(cannotAnswer(req({ kind: { type: 'auth' }, options: [opt('a', 'allowOnce')] }))).toBe(true);
    expect(cannotAnswer(req({ options: [] }))).toBe(true);
    expect(cannotAnswer(req({ options: [opt('a', 'allowOnce')] }))).toBe(false);
  });
});

describe('headlines', () => {
  it('names each card by what it asks, not by the raw tool', () => {
    expect(cardHeadline(req())).toBe('Bash');
    const question = req({
      kind: { type: 'question' },
      title: 'AskUserQuestion',
      form: { properties: { q0: { title: 'Pick one?' } } },
    });
    expect(cardHeadline(question)).toBe('Pick one?');
    // Several questions: their headers, each once.
    const several = (...headers: string[]) =>
      req({
        kind: { type: 'question' },
        title: 'AskUserQuestion',
        form: {
          properties: Object.fromEntries(
            headers.map((header, i) => [`q${i}`, { title: `Question ${i}?`, description: header }]),
          ),
        },
      });
    expect(cardHeadline(several('Scope', 'Order'))).toBe('Scope · Order');
    expect(cardHeadline(several('Currency', 'Currency'))).toBe('Currency');
    expect(cardHeadline(several('Currency', 'Rounding', 'Currency'))).toBe('Currency · Rounding');
    const plan = req({
      kind: { type: 'planApproval' },
      title: 'ExitPlanMode',
      payload: { toolInput: { plan: '\n# Plan: X\nbody' } },
    });
    expect(cardHeadline(plan)).toBe('Plan: X');
    expect(
      cardHeadline(req({ kind: { type: 'elicitation' }, title: 't', payload: { mcpServerName: 'gh' } })),
    ).toBe('gh');
    expect(cardHeadline(req({ kind: { type: 'planApproval' }, title: 'ExitPlanMode', payload: null }))).toBe(
      'ExitPlanMode',
    );
  });
});

describe('payloads', () => {
  it('reads the permission payload the runtime builds', () => {
    const p = permissionPayload(
      req({
        payload: {
          toolName: 'mcp__gh__create',
          toolInput: { a: 1 },
          mcpServer: { name: 'gh' },
          cwd: 'C:\\x',
        },
      }),
    );
    expect(p).toMatchObject({
      tool: 'mcp__gh__create',
      input: { a: 1 },
      server: 'gh',
      serverSource: null,
      cwd: 'C:\\x',
      agentType: null,
      displayTitle: null,
      matchedAskRule: null,
      requiresUserInteraction: false,
      hiddenCharacters: false,
    });
    expect(permissionPayload(req({ payload: null })).tool).toBe('Bash');
  });

  it('summarizes tools in one line', () => {
    expect(toolSummary('Bash', { command: 'cargo test\nand more' })).toBe('cargo test');
    expect(toolSummary('Edit', { file_path: 'C:\\a.rs', old_string: 'x' })).toBe('C:\\a.rs');
    expect(toolSummary('Grep', { pattern: 'TODO', path: 'src' })).toBe('TODO  in src');
    expect(toolSummary('WebFetch', { url: 'https://x.io' })).toBe('https://x.io');
    expect(toolSummary('Mystery', { foo: 'bar' })).toBe('bar');
    expect(toolSummary('Bash', 'raw')).toBe('raw');
    expect(toolSummary('Bash', { command: 'x'.repeat(500) }).length).toBe(240);
  });

  it('reads the plan text', () => {
    expect(planText(req({ payload: { toolInput: { plan: '# P' } } }))).toBe('# P');
    expect(planText(req({ payload: null }))).toBe('');
  });
});

describe('diffs', () => {
  it('splits lines and drops one trailing newline', () => {
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\r\nb\n')).toEqual(['a', 'b']);
  });

  it('diffs lines with context', () => {
    const lines = diffLines('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(lines).toEqual([
      { kind: 'context', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'context', text: 'c' },
      { kind: 'context', text: 'd' },
      { kind: 'add', text: 'e' },
    ]);
    expect(diffCounts(lines)).toEqual({ added: 2, removed: 1 });
  });

  it('folds long unchanged runs', () => {
    const old = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    const next = old.replace('line 15', 'LINE 15');
    const rows = foldContext(diffLines(old, next), 3);
    expect(rows.filter((r) => r.kind === 'gap')).toEqual([
      { kind: 'gap', count: 12 },
      { kind: 'gap', count: 11 },
    ]);
    expect(rows.filter((r) => r.kind !== 'gap' && r.kind !== 'context')).toHaveLength(2);
  });

  it('builds diffs from Edit, MultiEdit and Write inputs only', () => {
    expect(
      editDiffs('Edit', { file_path: 'a', old_string: 'x', new_string: 'y', replace_all: true }),
    ).toEqual([
      {
        file: 'a',
        index: null,
        whole: false,
        replaceAll: true,
        lines: [
          { kind: 'del', text: 'x' },
          { kind: 'add', text: 'y' },
        ],
        plain: false,
        refine: null,
      },
    ]);
    const multi = editDiffs('MultiEdit', {
      file_path: 'b',
      edits: [
        { old_string: '1', new_string: '2' },
        { old_string: '3', new_string: '4' },
      ],
    });
    expect(multi?.map((d) => d.index)).toEqual([1, 2]);
    expect(editDiffs('Write', { file_path: 'c', content: 'one\ntwo\n' })?.[0]).toMatchObject({
      whole: true,
      lines: [
        { kind: 'add', text: 'one' },
        { kind: 'add', text: 'two' },
      ],
    });
    expect(editDiffs('Bash', { command: 'ls' })).toBeNull();
    expect(editDiffs('Edit', { file_path: 'a', old_string: 1 })).toBeNull();
    expect(editDiffs('MultiEdit', { file_path: 'a', edits: [{ old_string: 'x' }] })).toBeNull();
  });
});

describe('schema forms', () => {
  const schema: Value = {
    type: 'object',
    properties: {
      q0: { type: 'string', enum: ['A', 'B'], title: 'Pick', 'x-optionDescriptions': ['first', ''] },
      q1: { type: 'array', items: { type: 'string', enum: ['x', 'y'] }, minItems: 1, title: 'Many' },
      name: { type: 'string', title: 'Name', maxLength: 5 },
      count: { type: 'integer', minimum: 1, maximum: 3 },
      ratio: { type: 'number' },
      ok: { type: 'boolean', default: true },
      repo: { type: 'string', enum: ['r1', 'r2'], enumNames: ['Repo one', 'Repo two'] },
      pick: {
        oneOf: [
          { const: 'a', title: 'Alpha' },
          { const: 'b', title: null },
        ],
      },
    },
    required: ['q0', 'q1', 'name'],
  };

  it('maps the supported subset', () => {
    const { fields, supported } = formModel(schema);
    expect(supported).toBe(true);
    expect(fields.map((f) => [f.key, f.kind, f.required])).toEqual([
      ['q0', 'choice', true],
      ['q1', 'multiChoice', true],
      ['name', 'text', true],
      ['count', 'integer', false],
      ['ratio', 'number', false],
      ['ok', 'boolean', false],
      ['repo', 'choice', false],
      ['pick', 'choice', false],
    ]);
    expect(fields[0]?.choices).toEqual([
      { value: 'A', label: 'A', description: 'first' },
      { value: 'B', label: 'B', description: null },
    ]);
    expect(fields[6]?.choices.map((c) => c.label)).toEqual(['Repo one', 'Repo two']);
    expect(fields[7]?.choices.map((c) => c.label)).toEqual(['Alpha', 'b']);
  });

  it('reports nested or unknown types as unsupported', () => {
    expect(formModel({ type: 'object', properties: { o: { type: 'object' } } }).supported).toBe(false);
    expect(formModel({ type: 'array' })).toEqual({ fields: [], supported: false });
    expect(formModel(null)).toEqual({ fields: [], supported: false });
  });

  it('validates required, ranges, lengths and choices', () => {
    const { fields } = formModel(schema);
    const values = initialValues(fields);
    expect(values.ok).toBe(true);
    expect(validate(fields, values)).toEqual({ q0: 'required', q1: 'required', name: 'required' });
    values.q0 = 'A';
    values.q1 = ['y'];
    values.name = 'toolong';
    values.count = '7';
    values.ratio = 'abc';
    expect(validate(fields, values)).toEqual({ name: 'maxLength', count: 'maximum', ratio: 'number' });
    values.name = 'ok';
    values.count = '2.5';
    values.ratio = '0.5';
    expect(validate(fields, values)).toEqual({ count: 'integer' });
    const count = fields.find((f) => f.key === 'count');
    if (!count) throw new Error('missing');
    expect(fieldError(count, '0')).toBe('minimum');
    expect(fieldError({ ...count, kind: 'choice', choices: [] }, 'zzz')).toBe('choice');
  });

  it('turns values into typed formValues, leaving empty optional fields out', () => {
    const { fields } = formModel(schema);
    const values = { ...initialValues(fields), q0: 'B', q1: ['x', 'y'], name: 'n', count: ' 3 ' };
    expect(toFormValues(fields, values)).toEqual({ q0: 'B', q1: ['x', 'y'], name: 'n', count: 3, ok: true });
  });
});
