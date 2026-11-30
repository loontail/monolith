// A stand-in parser for stylesheets, so `monolith/ui-colours` reads them too: a file is one empty
// program, and the rule scans its text. Nothing else lints CSS (Prettier formats it).

/** @type {import('eslint').Linter.Parser} */
export default {
  meta: { name: 'monolith-css' },
  parseForESLint(code) {
    const lines = code.split(/\r\n|\r|\n/);
    return {
      ast: {
        type: 'Program',
        sourceType: 'module',
        body: [],
        comments: [],
        tokens: [],
        range: [0, code.length],
        loc: {
          start: { line: 1, column: 0 },
          end: { line: lines.length, column: lines.at(-1)?.length ?? 0 },
        },
      },
      visitorKeys: { Program: [] },
    };
  },
};
