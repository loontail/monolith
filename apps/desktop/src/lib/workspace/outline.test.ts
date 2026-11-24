import { languages } from '@codemirror/language-data';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { outlineOf } from './editor/outline';
import { filterOutline } from './outline';

async function outline(language: string, doc: string): Promise<[string, number, number][]> {
  const support = await languages.find((l) => l.name === language)?.load();
  if (!support) throw new Error(language);
  return outlineOf(EditorState.create({ doc, extensions: [support] })).map((i) => [i.name, i.line, i.depth]);
}

describe('the file outline (W4-05, from Lezer)', () => {
  it('Rust: items, impl blocks and their methods', async () => {
    const doc =
      'pub struct Walk;\n\nimpl Walk {\n    fn run(&self) {}\n}\n\nmod tests {\n    fn t() {}\n}\nconst A: u8 = 1;\n';
    expect(await outline('Rust', doc)).toEqual([
      ['Walk', 1, 0],
      ['impl Walk', 3, 0],
      ['run', 4, 1],
      ['tests', 7, 0],
      ['t', 8, 1],
      ['A', 10, 0],
    ]);
  });

  it('TypeScript: functions, classes with methods, types, top-level variables only', async () => {
    const doc =
      'export const a = 1;\nfunction f() {\n  const inner = 2;\n}\nclass C {\n  run() {}\n}\nexport interface I {}\ntype T = string;\n';
    expect(await outline('TypeScript', doc)).toEqual([
      ['a', 1, 0],
      ['f', 2, 0],
      ['C', 5, 0],
      ['run', 6, 1],
      ['I', 8, 0],
      ['T', 9, 0],
    ]);
  });

  it('Python, Go and Markdown', async () => {
    expect(
      await outline('Python', 'class A:\n    def m(self):\n        pass\n\ndef g():\n    pass\n'),
    ).toEqual([
      ['A', 1, 0],
      ['m', 2, 1],
      ['g', 5, 0],
    ]);
    expect(await outline('Go', 'package p\n\ntype S struct{}\n\nfunc (s S) M() {}\n\nfunc F() {}\n')).toEqual(
      [
        ['S', 3, 0],
        ['M', 5, 0],
        ['F', 7, 0],
      ],
    );
    expect(await outline('Markdown', '# One\n\ntext\n\n## Two ##\n\nThree\n=====\n')).toEqual([
      ['One', 1, 0],
      ['Two', 5, 1],
      ['Three', 7, 0],
    ]);
  });

  it('a file without a grammar has none', () => {
    expect(outlineOf(EditorState.create({ doc: 'fn main() {}\n' }))).toEqual([]);
  });

  it('filters by characters in order, exact starts first', () => {
    const items = ['walk', 'a_walk', 'w_a_l_k', 'other'].map((name, i) => ({ name, line: i + 1, depth: 0 }));
    expect(filterOutline(items, 'WALK').map((i) => i.name)).toEqual(['walk', 'a_walk', 'w_a_l_k']);
    expect(filterOutline(items, '')).toHaveLength(4);
  });
});
