// What states, notices, strips, decisions and code say, and to whom.

import { createRawSnippet, type Component } from 'svelte';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import {
  CodeBlock,
  DecisionBox,
  DecisionFrame,
  DiffRow,
  DiffRows,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  NoticeCard,
  QuestionStrip,
  StatusCard,
  Strip,
  type DiffLine,
} from '.';
import { Clock } from './icons';
import { LATE_MS } from './LoadingState.svelte';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown>): string =>
  render(component, { props }).body.replace(/<!--[\s\S]*?-->/g, '');
/** The attributes of the first tag that has `what` in it. */
function tag(html: string, what = ''): Record<string, string> {
  const tags = [...html.matchAll(/<([a-z]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g)];
  const of = [...(tags.find((m) => m[0].includes(what))?.[2] ?? '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)];
  return Object.fromEntries(of.map((m) => [m[1], m[2] ?? '']));
}
const text = (html: string) =>
  html
    .replace(/="[^"]*"/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const classes = (html: string, what = '') => (tag(html, what).class ?? '').split(' ');
const words = (said: string) => createRawSnippet(() => ({ render: () => `<span>${said}</span>` }));
const nothing = () => undefined;
const SCALES = ['page', 'panel', 'row'] as const;

describe('a state', () => {
  it('is a status, and an alert where something failed', () => {
    for (const scale of SCALES) {
      expect(tag(show(EmptyState, { scale, text: 'No changes' })).role).toBe('status');
      expect(tag(show(LoadingState, { scale })).role).toBe('status');
      expect(tag(show(ErrorState, { scale, text: 'The folder cannot be read' })).role).toBe('alert');
    }
  });

  it('that repeats one beside it is told once: the second is no live region', () => {
    expect(tag(show(ErrorState, { scale: 'row', text: 'Broken', live: false })).role).toBeUndefined();
    expect(tag(show(LoadingState, { scale: 'row', live: false })).role).toBeUndefined();
    expect(text(show(LoadingState, { scale: 'row', live: false }))).toBe('Loading…');
  });

  it('that loads is a spinner alone, which a screen reader hears as Loading', () => {
    for (const scale of SCALES) {
      const html = show(LoadingState, { scale });
      expect(text(html)).toBe('Loading…');
      expect(html).toMatch(/<span class="sr-only[^"]*">Loading…<\/span>/);
      expect(html).toContain('class="spinner');
    }
    expect(text(show(LoadingState, { scale: 'page', text: 'Starting the browser' }))).toBe(
      'Starting the browser',
    );
  });

  it('that loads in a row cuts its words with the ellipsis against them; on a page they wrap', () => {
    expect(
      tag(show(LoadingState, { scale: 'row', text: 'Reading the history' }), 'data-cut-text'),
    ).toHaveProperty('data-cut-text');
    expect(show(LoadingState, { scale: 'page', text: 'Starting the browser' })).not.toContain(
      'data-cut-text',
    );
  });

  it('that loads stands in the middle of its room, in a row at its start, the same size everywhere', () => {
    const spinner = (html: string) => /class="spinner[^"]*"[^>]*style="width: (\d+)px/.exec(html)?.[1];
    for (const scale of ['page', 'panel'] as const) {
      const html = show(LoadingState, { scale });
      expect(classes(html)).toEqual(
        expect.arrayContaining(['flex-1', 'items-center', 'justify-center-safe']),
      );
      expect(spinner(html)).toBe('16');
    }
    expect(classes(show(LoadingState, { scale: 'row' }))).not.toContain('flex-1');
    expect(spinner(show(LoadingState, { scale: 'row' }))).toBe('12');
  });

  it('that loads shows nothing for a moment, so what comes at once never flashes it', () => {
    expect(show(LoadingState, {})).toContain(`--late: ${LATE_MS}ms`);
    expect(show(LoadingState, {})).toMatch(/<span class="late /);
  });

  it('has its actions: on a page the first of several is the one thing, a lone one is quiet', () => {
    const buttons = (scale: string, labels: string[]) => {
      const html = show(EmptyState, {
        scale,
        title: 'No repository',
        text: 'atlas',
        actions: labels.map((label) => ({ label, onclick: nothing })),
      });
      return [...html.matchAll(/<button[^>]*class="([^"]*)"/g)].map((m) =>
        (m[1] as string).includes('bg-primary')
          ? 'primary'
          : (m[1] as string).includes('bg-control text-fg')
            ? 'quiet'
            : 'ghost',
      );
    };
    expect(buttons('page', ['Create', 'Clone'])).toEqual(['primary', 'quiet']);
    expect(buttons('page', ['Reload'])).toEqual(['quiet']);
    expect(buttons('panel', ['Try again', 'Open'])).toEqual(['quiet', 'ghost']);
    expect(buttons('row', ['Try again'])).toEqual(['ghost']);
  });

  it('whose action cannot be used says why; one that runs is busy', () => {
    const html = show(ErrorState, {
      text: 'Offline',
      actions: [
        { label: 'Sign in', why: 'Set by your organization', onclick: nothing },
        { label: 'Try again', busy: true, onclick: nothing },
      ],
    });
    expect(tag(html, 'data-why')['aria-description']).toBe('Set by your organization');
    expect(tag(html, 'aria-busy')['aria-disabled']).toBe('true');
  });

  it('is red only in a row', () => {
    const red = (scale: string) => show(ErrorState, { scale, text: 'Broken' }).includes('text-error');
    expect(SCALES.map(red)).toEqual([false, false, true]);
  });

  it('keeps the raw message folded away until it is asked for', () => {
    const html = show(ErrorState, { title: 'Broken', text: 'Why', details: 'E_RAW 17' });
    expect(tag(html, 'aria-expanded')['aria-expanded']).toBe('false');
    expect(html).not.toContain('E_RAW');
  });
});

describe('a notice', () => {
  const props = { icon: Clock, children: words('Limit reached until 21:00') };

  it('says it politely, or at once where it must', () => {
    expect(tag(show(Notice, props)).role).toBe('status');
    expect(tag(show(Notice, { ...props, role: 'alert' })).role).toBe('alert');
  });

  it('has its action and a close button of its own', () => {
    const html = show(Notice, { ...props, action: { label: 'Undo', onclick: nothing }, onclose: nothing });
    expect(text(html)).toBe('Limit reached until 21:00 Undo');
    expect(tag(html, 'aria-label')['aria-label']).toBe('Close');
    expect(show(Notice, props)).not.toContain('<button');
  });

  it('of an outcome is known as an overlay; a failure is said at once and stands out', () => {
    const html = show(NoticeCard, { ...props, onclose: nothing });
    expect(tag(html)).toMatchObject({ role: 'status', 'data-overlay': 'notice' });
    expect(tag(html)).not.toHaveProperty('data-own-esc');
    const failed = show(NoticeCard, { ...props, tone: 'error', onclose: nothing });
    expect(tag(failed).role).toBe('alert');
    expect(classes(failed)).toContain('border-line-strong');
  });

  it('on the frame is a piece of the sheet, in its tone, not a darker card', () => {
    expect(classes(show(NoticeCard, { ...props, onclose: nothing }))).toContain('surface-card');
    const ground = classes(show(NoticeCard, { ...props, ground: true, onclose: nothing }));
    expect(ground).toContain('surface-ground');
    expect(ground).not.toContain('surface-card');
    const status = classes(show(StatusCard, { title: 'Version 2.1 is ready', ground: true, notice: true }));
    expect(status).toEqual(expect.arrayContaining(['surface-ground', 'border-line']));
    expect(status).not.toContain('surface-card');
  });
});

describe('a strip', () => {
  const props = { icon: Clock, children: words('A merge is running') };

  it('is a status; a question is an alert dialog named by its words', () => {
    expect(tag(show(Strip, props)).role).toBe('status');
    expect(tag(show(Strip, props))).not.toHaveProperty('aria-labelledby');
    const html = show(QuestionStrip, { ...props, actions: words('yes') });
    expect(tag(html).role).toBe('alertdialog');
    expect(html).toContain(`id="${tag(html)['aria-labelledby']}"`);
    // No trap and no focus taken: it is not modal.
    expect(tag(html)).not.toHaveProperty('aria-modal');
    expect(html).not.toContain('autofocus');
  });

  it('is never an overlay: it stands in its place', () => {
    expect(show(Strip, props)).not.toContain('data-overlay');
  });

  it('asks to remember only where there is something to remember', () => {
    const ask = (more: object) => show(QuestionStrip, { ...props, actions: words('yes'), ...more });
    expect(text(ask({}))).toBe('A merge is running yes');
    expect(text(ask({ remember: false }))).toBe('A merge is running Remember yes');
    expect(tag(ask({ remember: true }), 'role="checkbox"')['aria-checked']).toBe('true');
  });

  it('shows how far it is as a line, from nothing to all of it', () => {
    const width = (progress: number | null) =>
      /width: ([\d.]+)%/.exec(show(QuestionStrip, { ...props, actions: words('x'), progress }))?.[1];
    expect([null, -1, 0.4, 7].map(width)).toEqual([undefined, '0', '40', '100']);
  });
});

describe('a decision', () => {
  it('is named, keeps Esc to itself, and is amber only where it waits for the user', () => {
    const props = { title: 'Run a command?', context: 'atlas', children: words('x'), actions: words('y') };
    const html = show(DecisionFrame, props);
    expect(tag(html)).toHaveProperty('data-own-esc');
    expect(html).toContain(`id="${tag(html)['aria-labelledby']}"`);
    expect(classes(html)).toContain('border-attention-fill');
    expect(classes(show(DecisionFrame, { ...props, tone: 'plain' }))).toContain('border-line-strong');
  });

  it('shows what it is about in full: it wraps and is never cut', () => {
    const box = classes(show(DecisionBox, { children: words('rm -rf build') }));
    expect(box).toEqual(expect.arrayContaining(['whitespace-pre-wrap', 'wrap-anywhere', 'select-text']));
    expect(box.some((c) => /truncate|line-clamp|overflow-hidden/.test(c))).toBe(false);
  });
});

describe('a block of code', () => {
  it('is text, whatever it holds', () => {
    const code = '<script>alert(1)</script>\n&amp;';
    const html = show(CodeBlock, { code, language: 'html' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script>alert(1)&lt;/script>\n&amp;amp;');
  });

  it('with no language has no head: its copy button stands beside the first line', () => {
    const html = show(CodeBlock, { code: 'pnpm install' });
    expect(html).not.toContain('data-cut-text');
    expect(html).not.toContain('h-8');
    expect(html.indexOf('</pre>')).toBeLessThan(html.indexOf('<button'));
    expect(show(CodeBlock, { code: 'x', language: 'rust' }).indexOf('<button')).toBeLessThan(
      show(CodeBlock, { code: 'x', language: 'rust' }).indexOf('<pre'),
    );
  });

  it('cuts its language with the ellipsis against it', () => {
    const html = show(CodeBlock, { code: 'x', language: 'Rust script' });
    expect(tag(html, 'data-cut-text').class).toContain('text-muted');
  });

  it('in coloured runs is the same text, line by line', () => {
    const runs = [
      [
        { text: 'fn ', cls: 'tok-keyword' },
        { text: 'main() {', cls: null },
      ],
      [],
      [{ text: '}', cls: null }],
    ];
    const html = show(CodeBlock, { code: 'fn main() {\n\n}', runs });
    const inner = /<code[^>]*>([\s\S]*)<\/code>/.exec(html)?.[1] ?? '';
    expect(inner.replace(/<[^>]*>/g, '')).toBe('fn main() {\n\n}');
    expect(inner).toContain('class="tok-keyword"');
  });
});

describe('a diff', () => {
  const add: DiffLine = { kind: 'add', old: null, new: 12, text: '  let x = 1;' };
  const del: DiffLine = { kind: 'del', old: 11, new: null, text: '  let x = 0;' };
  const same: DiffLine = { kind: 'context', old: 10, new: 11, text: 'fn main() {' };

  it('says what was added and removed, not by its tint alone', () => {
    expect(text(show(DiffRow, { row: add }))).toBe('12 + Added let x = 1;');
    expect(text(show(DiffRow, { row: del }))).toBe('11 − Removed let x = 0;');
    // One column of numbers: an unchanged line's new one.
    expect(text(show(DiffRow, { row: same }))).toBe('11 fn main() {');
    // The sign stands beside the number in its colour, also where there are no numbers.
    expect(show(DiffRow, { row: add })).toContain('text-change-add');
    expect(show(DiffRow, { row: del })).toContain('text-change-del');
    expect(text(show(DiffRow, { row: add, gutter: 'none' }))).toBe('+ Added let x = 1;');
  });

  it('keeps unchanged lines quiet and colours a changed one where it has runs', () => {
    expect(classes(show(DiffRow, { row: same }))).toContain('text-faint');
    expect(classes(show(DiffRow, { row: add }))).toContain('text-fg');
    const runs = [
      { text: 'let', token: 'keyword' },
      { text: ' x = 1;', token: null },
    ];
    expect(show(DiffRow, { row: add, runs })).toContain('<span class="syn-keyword">let</span>');
    expect(text(show(DiffRow, { row: add, runs }))).toBe('12 + Added let x = 1;');
  });

  it('draws an unchanged line of code as the editor does: the text’s colour, its tokens coloured', () => {
    // Before its colours come it is already in the text's colour: they fill in, nothing else moves.
    expect(classes(show(DiffRow, { row: same, code: true }))).toContain('text-fg');
    expect(classes(show(DiffRow, { row: same, code: true }))).not.toContain('text-faint');
    const runs = [
      { text: 'fn', token: 'keyword' },
      { text: ' main() { ', token: null },
      { text: '// go', token: 'comment' },
    ];
    const row = { ...same, text: 'fn main() { // go' };
    const html = show(DiffRow, { row, runs, code: true });
    expect(html).toContain('<span class="syn-keyword">fn</span>');
    // Every role keeps its colour on a tint too: each reads there (palette.test.ts).
    expect(html).toContain('<span class="syn-comment">// go</span>');
    expect(show(DiffRow, { row: { ...add, text: row.text }, runs })).toContain(
      '<span class="syn-comment">// go</span>',
    );
  });

  it('marks the words that changed on the strong tint, in the text’s colour', () => {
    const runs = [
      { text: '  ', token: null },
      { text: 'let', token: 'keyword' },
      { text: ' x = ', token: null },
      { text: '1', token: 'number' },
      { text: ';', token: null },
    ];
    /** The words drawn as changed, with the classes they are drawn with; and the text, all of it. */
    const marked = (html: string) =>
      [...html.matchAll(/<span class="([^"]*-strong[^"]*)">([^<]*)<\/span>/g)].map((m) => [m[1], m[2]]);
    const all = (html: string) => html.replace(/<[^>]*>/g, '');
    const html = show(DiffRow, { row: add, runs, changed: [[10, 11]] });
    expect(html).toContain('<span class="syn-keyword">let</span>');
    expect(marked(html)).toEqual([['rounded-2xs bg-diff-add-strong text-fg', '1']]);
    expect(html).not.toContain('syn-number');
    expect(all(html)).toContain('  let x = 1;');
    // Plain text, and a removed line, the same.
    const removed = show(DiffRow, { row: del, changed: [[10, 11]] });
    expect(marked(removed)).toEqual([['rounded-2xs bg-diff-del-strong text-fg', '0']]);
    expect(all(removed)).toContain('  let x = 0;');
    // An unchanged line has none.
    expect(show(DiffRow, { row: same, changed: [[0, 2]] })).not.toContain('strong');
  });

  it('has faint numbers, muted on its tints where faint does not read (2.3)', () => {
    const number = (html: string) => classes(html, 'data-diff-number');
    expect(number(show(DiffRow, { row: same }))).toContain('text-faint');
    for (const row of [add, del]) {
      expect(number(show(DiffRow, { row }))).toContain('text-muted');
      expect(number(show(DiffRow, { row }))).not.toContain('text-faint');
    }
  });

  it('shows its lines as text, spaces and all', () => {
    const row: DiffLine = { kind: 'add', old: null, new: 1, text: '\t<img src=x onerror=alert(1)>  ' };
    const html = show(DiffRow, { row });
    expect(html).not.toContain('<img');
    expect(html).toContain('\t&lt;img src=x onerror=alert(1)>  </span>');
    expect(classes(html)).toContain('whitespace-pre');
  });

  it('marks the selected line for everyone', () => {
    expect(tag(show(DiffRow, { row: add, selected: true }))['aria-current']).toBe('true');
    expect(tag(show(DiffRow, { row: add, current: true }))['aria-current']).toBe('true');
    expect(tag(show(DiffRow, { row: add }))).not.toHaveProperty('aria-current');
  });

  it('draws a picked line by its filled number cell, a current one not at all', () => {
    const number = (html: string) => classes(html, 'data-diff-number');
    expect(number(show(DiffRow, { row: add, selected: true }))).toContain('bg-selected');
    expect(number(show(DiffRow, { row: add, current: true }))).not.toContain('bg-selected');
    expect(show(DiffRow, { row: add, current: true })).not.toContain('bg-fg');
  });

  it('unfolds by a button, and is words alone where nobody can unfold', () => {
    const fold: DiffLine = { kind: 'fold', from: 1, count: 40, text: '40 unchanged lines' };
    const html = show(DiffRow, { row: fold, onunfold: nothing });
    expect(text(html)).toBe('40 unchanged lines');
    expect(tag(html, '<button')).not.toHaveProperty('disabled');
    const idle = show(DiffRow, { row: fold });
    expect(idle).not.toContain('<button');
    expect(text(idle)).toBe('40 unchanged lines');
    expect(text(show(DiffRow, { row: { kind: 'fold', from: 1, count: 2 }, onunfold: nothing }))).toBe(
      'Show more',
    );
  });

  it('is named, has room for its longest number, and says what is cut', () => {
    const rows: DiffLine[] = Array.from({ length: 30 }, (_, i) => ({
      kind: 'context',
      old: 9990 + i,
      new: 9990 + i,
      text: `line ${i}`,
    }));
    const html = show(DiffRows, { rows, label: 'session.rs', cap: 10 });
    expect(tag(html)).toMatchObject({ role: 'group', 'aria-label': 'session.rs' });
    expect(tag(html).style).toContain('--diff-gutter: max(24px, 5ch)');
    expect(html.match(/data-diff=/g)).toHaveLength(10);
    expect(text(html).endsWith('Show all')).toBe(true);
    expect(text(show(DiffRows, { rows, label: 'x' }))).not.toContain('Show all');
  });
});
