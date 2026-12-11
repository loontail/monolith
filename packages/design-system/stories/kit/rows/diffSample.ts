// The diffs the stories of DiffRow and DiffRows show, and a stand-in for the app's syntax colours
// (`DiffRows` `syntax`): the app hands its editor's grammars in; a story colours a few words of Rust
// by a pattern, enough to show the rows as code.

import type { DiffLine, DiffPainter, DiffRun, DiffSyntax, DiffSyntaxLine } from '../../../src/types';

/** A hunk of a Rust file: unchanged lines, a changed pair, lines gained and lost, a fold. */
export const RUST: readonly DiffLine[] = [
  { kind: 'hunk', text: '@@ -40,9 +40,11 @@ impl Session {' },
  { kind: 'context', old: 40, new: 40, text: '    pub fn open(path: &Path) -> Result<Self> {' },
  { kind: 'context', old: 41, new: 41, text: '        let file = File::open(path)?;' },
  { kind: 'del', old: 42, new: null, text: '        let lines = read_lines(file, 64)?;' },
  { kind: 'add', old: null, new: 42, text: '        let lines = read_lines(file, LIMIT)?;' },
  { kind: 'add', old: null, new: 43, text: '        // The transcript is read once, at open.' },
  { kind: 'add', old: null, new: 44, text: '        let transcript = Transcript::from(&lines);' },
  { kind: 'context', old: 43, new: 45, text: '        Ok(Self { lines, state: State::Idle })' },
  { kind: 'del', old: 44, new: null, text: '    }' },
  { kind: 'add', old: null, new: 46, text: '    } // open' },
  { kind: 'fold', from: 45, count: 120, text: '120 unchanged lines' },
  { kind: 'context', old: 165, new: 167, text: '}' },
  { kind: 'note', text: 'No newline at end of file' },
];

/** Plain text: a few lines of a README. */
export const PLAIN: readonly DiffLine[] = [
  { kind: 'context', old: 1, new: 1, text: '# Monolith' },
  { kind: 'context', old: 2, new: 2, text: '' },
  { kind: 'del', old: 3, new: null, text: 'A desktop cockpit for Windows.' },
  { kind: 'add', old: null, new: 3, text: 'A desktop cockpit for Windows and macOS.' },
  { kind: 'context', old: 4, new: 4, text: '' },
];

/** A long diff: so many lines that it comes in pieces, and a cap cuts it. */
export const LONG: readonly DiffLine[] = Array.from({ length: 240 }, (_, i): DiffLine => {
  const n = i + 1;
  if (i % 7 === 3) return { kind: 'del', old: n, new: null, text: `    let value_${n} = old_value(${n});` };
  if (i % 7 === 4) return { kind: 'add', old: null, new: n, text: `    let value_${n} = new_value(${n});` };
  return { kind: 'context', old: n, new: n, text: `    step(${n});` };
});

/** A line too long for its row: it scrolls sideways, with its tint. */
export const WIDE: readonly DiffLine[] = [
  {
    kind: 'del',
    old: 1,
    new: null,
    text: 'const message = "a line far longer than the card it stands in, so that the rows scroll sideways together with their tints";',
  },
  {
    kind: 'add',
    old: null,
    new: 1,
    text: 'const message = "a line far longer than the card it stands in, so that the rows scroll sideways together with their tints and more";',
  },
  { kind: 'context', old: 2, new: 2, text: 'export default message;' },
];

const WORDS: readonly [RegExp, string][] = [
  [/^\/\/.*/, 'comment'],
  [/^"(?:[^"\\]|\\.)*"/, 'string'],
  [/^\b(?:pub|fn|let|impl|const|export|default|mut|use)\b/, 'keyword'],
  [/^\b(?:Ok|Err|Some|None|Self)\b/, 'constant'],
  [/^\b\d+\b/, 'number'],
  [/^\b[A-Z][A-Za-z]*\b/, 'type'],
  [/^\b[a-z_]+(?=\()/, 'function'],
  [/^[{}()[\];,.?&:]/, 'punctuation'],
];

/** A line's runs by the patterns above. */
export function runsOf(text: string): DiffRun[] {
  const runs: DiffRun[] = [];
  let rest = text;
  while (rest.length > 0) {
    const hit = WORDS.map(([re, token]) => [re.exec(rest)?.[0], token] as const).find(([word]) => word);
    const [word, token] = hit ?? [rest[0] ?? '', null];
    const last = runs.at(-1);
    if (token === null && last && last.token === null)
      runs[runs.length - 1] = { text: last.text + word, token };
    else runs.push({ text: word ?? '', token });
    rest = rest.slice((word ?? ' ').length);
  }
  return runs;
}

class Colours implements DiffPainter {
  #done = false;
  constructor(readonly path: string) {}
  async parse(_parser: unknown, job: { stopped: boolean }, ready: () => void): Promise<void> {
    if (job.stopped) return;
    this.#done = true;
    ready();
  }
  runs(line: DiffSyntaxLine): readonly DiffRun[] | null {
    return this.#done ? runsOf(line.text) : null;
  }
}

/** The stand-in: a grammar for `.rs` and `.ts` files, none for any other. */
export const syntax = async (): Promise<DiffSyntax> => ({
  grammarOf: (path) => (/\.(rs|ts)$/.test(path) ? 'sample' : null),
  parserOf: async () => 'sample',
  DiffColours: Colours,
});
