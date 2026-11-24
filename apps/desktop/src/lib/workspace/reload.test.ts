import { history, undoDepth } from '@codemirror/commands';
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { eolExtension, eolMapOf, serialize } from './eol';
import { planReload, RELOAD_EVENT } from './reload';

/** A 50k-line, about 5 MB JavaScript-like file (S-IDE-2's document). */
function bigFile(eol = '\n'): string[] {
  const lines: string[] = [];
  for (let i = 1; i <= 50_000; i++) {
    lines.push(
      `  const value${i} = compute(${i}, "row ${i} of the generated test document", [${i % 7}, ${i % 13}, ${i % 29}]); // ${i}`,
    );
  }
  return lines.map((l, i) => (i < lines.length - 1 ? l + eol : l));
}

function open(text: string, selection?: EditorSelection): EditorState {
  return EditorState.create({
    doc: text,
    selection,
    extensions: [history(), eolExtension(eolMapOf(text)), EditorState.allowMultipleSelections.of(true)],
  });
}

const pos = (state: EditorState, line: number, col: number) => state.doc.line(line).from + col;
const lc = (state: EditorState, p: number) => {
  const line = state.doc.lineAt(p);
  return `${line.number}:${p - line.from}`;
};

describe('reload by diff (W3-14; spike-ide rec 18)', () => {
  it('keeps the cursor and the selection in the spike’s 50k-line scenario', () => {
    const lines = bigFile();
    const text = lines.join('');
    expect(text.length).toBeGreaterThan(5_000_000);
    let state = open(text);
    state = state.update({
      selection: EditorSelection.create([
        EditorSelection.cursor(pos(state, 40002, 10)),
        EditorSelection.range(pos(state, 40003, 2), pos(state, 40003, 20)),
      ]),
    }).state;
    // The outside change: 10 lines at line 100, line 30000 edited, lines 45000-45004 gone,
    // one line appended.
    const next = [...lines];
    next[next.length - 1] += '\n';
    next.push('// appended by another program');
    next.splice(44_999, 5);
    next[29_999] = '  const edited = true;\n';
    next.splice(99, 0, ...Array.from({ length: 10 }, (_, i) => `// inserted ${i}\n`));
    const fresh = next.join('');
    const started = performance.now();
    const plan = planReload(state, fresh);
    const reloaded = state.update(plan.spec).state;
    const ms = performance.now() - started;
    expect(plan.crude).toBe(false);
    expect(reloaded.doc.toString()).toBe(fresh);
    expect(serialize(reloaded)).toBe(fresh);
    expect(reloaded.selection.ranges.map((r) => `${lc(reloaded, r.anchor)}-${lc(reloaded, r.head)}`)).toEqual(
      ['40012:10-40012:10', '40013:2-40013:20'],
    );
    // Not an undo step, and marked as a reload.
    expect(undoDepth(reloaded)).toBe(0);
    const tr = state.update(plan.spec);
    expect(tr.isUserEvent(RELOAD_EVENT)).toBe(true);
    expect(ms).toBeLessThan(400);
  });

  it('reloads the re-indented 5 MB file within 100 ms through the line-and-column fallback', () => {
    const lines = bigFile();
    const text = lines.join('');
    let state = open(text);
    state = state.update({
      selection: EditorSelection.create([
        EditorSelection.cursor(pos(state, 40002, 10)),
        EditorSelection.range(pos(state, 40003, 2), pos(state, 40003, 20)),
      ]),
    }).state;
    const fresh = lines.map((l) => `  ${l}`).join('');
    // Warm the code paths once (the first call pays for compilation).
    planReload(open('a\nb\n'), '  a\n  b\n');
    const times: number[] = [];
    let plan = planReload(state, fresh);
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      plan = planReload(state, fresh);
      state.update(plan.spec);
      times.push(performance.now() - started);
    }
    const reloaded = state.update(plan.spec).state;
    expect(plan.crude).toBe(true);
    expect(reloaded.doc.toString()).toBe(fresh);
    // By line and column: the same lines, the same columns (now 2 to the left of the text).
    expect(reloaded.selection.ranges.map((r) => `${lc(reloaded, r.anchor)}-${lc(reloaded, r.head)}`)).toEqual(
      ['40002:10-40002:10', '40003:2-40003:20'],
    );
    expect(Math.min(...times)).toBeLessThan(100);
  });

  it('takes the new file’s own line breaks', () => {
    const state = open('a\r\nb\r\nc\r\n');
    const plan = planReload(state, 'a\r\nB\nc\r\n');
    const reloaded = state.update(plan.spec).state;
    expect(serialize(reloaded)).toBe('a\r\nB\nc\r\n');
    expect(plan.changed.length).toBeGreaterThan(0);
  });

  it('changes nothing for the same text, but still takes the bytes’ breaks', () => {
    const state = open('a\nb\n');
    const plan = planReload(state, 'a\r\nb\r\n');
    const reloaded = state.update(plan.spec).state;
    expect(reloaded.doc.toString()).toBe('a\nb\n');
    expect(serialize(reloaded)).toBe('a\r\nb\r\n');
  });
});
