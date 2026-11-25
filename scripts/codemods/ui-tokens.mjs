#!/usr/bin/env node
// Codemod of the redesign's first step (docs/design/redesign/design-system.md 5.9): the old
// visual names (shadcn colours, pixel text sizes, radii, layers, durations) become the names of
// styles/tokens.css and styles/theme.css. It ran once over apps/desktop/src; a branch that
// missed it runs it over its own files before it merges. Deleted with the last old name.
//
//   node scripts/codemods/ui-tokens.mjs                 every .svelte and .ts file of the app
//   node scripts/codemods/ui-tokens.mjs <files...>      only these
//   node scripts/codemods/ui-tokens.mjs --check [files] changes nothing, exit 1 when a file would change
//
// It is not idempotent by nature (`rounded-md` becomes `rounded-sm`), so each class string is
// rewritten in one pass and a file without any old colour, size, layer or motion name is left
// alone. Run `prettier --write` on the result. Not handled, and reported instead: fixed colours
// (`bg-white`, `text-[#…]`), arbitrary shadows, the syntax variables that are gone (the blue of
// `--syn-title` was a status letter's and a counter's: `text-attention` or `text-ok`) and anything
// else that needs a decision.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const app = join(root, 'apps', 'desktop');
const require = createRequire(join(app, 'package.json'));

/** An old colour name: what it is called as a ground, as text and everywhere else. */
const COLOURS = {
  background: { bg: 'ground', surface: 'surface-ground', text: 'ground', other: 'ground' },
  foreground: { bg: 'fg', text: 'fg', other: 'fg' },
  body: { bg: 'nav', text: 'nav', other: 'nav' },
  'muted-foreground': { bg: 'muted', text: 'muted', other: 'muted' },
  card: { bg: 'card', surface: 'surface-card', text: 'card', other: 'card' },
  popover: { bg: 'card', surface: 'surface-card', text: 'card', other: 'card' },
  composer: { bg: 'card', surface: 'surface-card', text: 'card', other: 'card' },
  code: { bg: 'card', surface: 'surface-card', text: 'card', other: 'card' },
  'code-head': { bg: 'card', surface: 'surface-card', text: 'card', other: 'card' },
  input: { bg: 'card', surface: 'surface-card', text: 'card', other: 'line-strong' },
  sidebar: { bg: 'side', surface: 'surface-side', text: 'side', other: 'side' },
  'card-foreground': { bg: 'fg', text: 'fg', other: 'fg' },
  'popover-foreground': { bg: 'fg', text: 'fg', other: 'fg' },
  'secondary-foreground': { bg: 'fg', text: 'fg', other: 'fg' },
  'accent-foreground': { bg: 'fg', text: 'fg', other: 'fg' },
  'sidebar-foreground': { bg: 'fg', text: 'fg', other: 'fg' },
  'primary-foreground': { bg: 'on-primary', text: 'on-primary', other: 'on-primary' },
  secondary: { bg: 'selected', text: 'muted', other: 'selected' },
  accent: { bg: 'selected', text: 'fg', other: 'selected' },
  bubble: { bg: 'selected', text: 'fg', other: 'selected' },
  destructive: { bg: 'error-fill', text: 'error', other: 'error' },
  border: { bg: 'line', text: 'line', other: 'line' },
  'border-strong': { bg: 'line-strong', text: 'line-strong', other: 'line-strong' },
  ring: { bg: 'primary', text: 'primary', other: 'primary' },
  'state-working': { bg: 'fg', text: 'fg', other: 'fg' },
  'state-attention': { bg: 'attention-fill', text: 'attention', other: 'attention-fill' },
  'state-error': { bg: 'error-fill', text: 'error', other: 'error' },
  'state-done': { bg: 'ok-fill', text: 'ok', other: 'ok' },
  'state-idle': { bg: 'faint', text: 'faint', other: 'faint' },
};
/** `muted` means the grey ground in the old names and the second text colour in the new ones. */
const OLD_MUTED = /^bg-muted(\/.+)?$/;

/** Colour utilities; `border-t-…` and the like keep their side. */
const COLOUR_UTILITY =
  /^((?:bg|text|fill|stroke|from|via|to|accent|caret|placeholder|decoration|outline|divide|shadow|inset-ring|ring-offset|ring)|border(?:-[trblxyse])?)-([a-z-]+?)(\/(?:\[[^\]]+\]|[0-9.]+))?$/;

/** Variables of the old palettes in styles, `style:` values and CodeMirror themes. */
const VARIABLES = {
  background: 'ground',
  foreground: 'fg',
  body: 'fg-nav',
  'muted-foreground': 'fg-muted',
  faint: 'fg-faint',
  'card-foreground': 'fg',
  popover: 'card',
  'popover-foreground': 'fg',
  'primary-foreground': 'on-primary',
  secondary: 'selected',
  'secondary-foreground': 'fg',
  muted: 'selected',
  accent: 'selected',
  'accent-foreground': 'fg',
  destructive: 'error-text',
  border: 'line',
  'border-strong': 'line-strong',
  input: 'card',
  ring: 'primary',
  sidebar: 'side',
  'sidebar-foreground': 'fg',
  composer: 'card',
  bubble: 'selected',
  code: 'card',
  'code-head': 'card',
  'inline-code': 'selected',
  backdrop: 'scrim',
  scrollbar: 'thumb',
  'scrollbar-hover': 'thumb-hover',
  'state-working': 'fg',
  'state-attention': 'attention-text',
  'state-error': 'error-text',
  'state-done': 'ok-text',
  'state-idle': 'fg-faint',
};

/** Utilities with a variable in brackets that have a name now. */
const ARBITRARY = {
  'text-[var(--state-attention)]': 'text-attention',
  'text-[var(--state-error)]': 'text-error',
  'border-[var(--state-error)]': 'border-error',
  'bg-[var(--state-error)]': 'bg-error-fill',
  'bg-[var(--state-done)]': 'bg-ok-fill',
  'bg-[var(--faint)]': 'bg-faint',
  'bg-[var(--backdrop)]': 'bg-scrim',
  'bg-[rgb(245_165_36/0.08)]': 'bg-attention-fill/8',
  'bg-primary/88': 'bg-primary-hover',
  'bg-primary/80': 'bg-primary-hover',
  'w-[var(--sidebar-w)]': 'w-68',
  'h-[var(--titlebar-h)]': 'h-11',
  'h-[var(--statusbar-h)]': 'h-5.5',
};

const LAYERS = {
  'z-10': 'z-sticky',
  'z-20': 'z-bar',
  'z-30': 'z-float',
  'z-50': 'z-pop',
  'z-[60]': 'z-notice',
  // The viewer frames lay one above their tab and one below its covers: the covers keep a layer.
  'z-[1]': null,
  'z-[2]': 'z-sticky',
};

/** What a corner was and is: every step of the scale moved down by one. */
const RADII = { '2xl': 'xl', xl: 'md', lg: 'md', md: 'sm', sm: 'sm' };

/** A pixel text size as a step of the scale. */
function textStep(px) {
  if (px <= 12) return 'caption';
  if (px < 13) return 'label';
  if (px < 15) return 'base';
  if (px <= 17) return 'title';
  if (px <= 22) return 'page';
  return 'hero';
}

/** `hover:data-[x=y]:!bg-card/50` as its variants, `!` and the utility. */
function parts(token) {
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) cut = i + 1;
  }
  const rest = token.slice(cut);
  const important = rest.startsWith('!') ? '!' : '';
  return { variants: token.slice(0, cut), important, utility: rest.slice(important.length) };
}

/** The new name of a utility; null drops it, undefined keeps it as it is. */
function renamed(utility, variants, context) {
  if (utility in ARBITRARY) return ARBITRARY[utility];
  if (utility in LAYERS) return LAYERS[utility];
  if (utility === 'eyebrow') return 'text-label';
  if (utility === 'ease-standard' || /^duration-\d+$/.test(utility)) return null;
  if (utility === 'shadow-popover') return 'shadow-pop';
  if (utility === 'shadow-lg' || utility === 'shadow-sm') return null;

  const size = /^text-\[([0-9.]+)px\]$/.exec(utility);
  if (size) {
    const step = textStep(Number(size[1]));
    return step === 'label' && context.mono ? 'text-code' : `text-${step}`;
  }

  const radius = /^rounded(-[trblse]{1,2})?(?:-(2xl|xl|lg|md|sm|\[[0-9.]+px\]))?$/.exec(utility);
  if (radius) {
    const side = radius[1] ?? '';
    const step = radius[2];
    if (step === undefined) return `rounded${side}-xs`;
    if (step in RADII) return `rounded${side}-${RADII[step]}`;
    const px = Number(step.slice(1, -3));
    return `rounded${side}-${px <= 5 ? 'xs' : px <= 6 ? 'sm' : px <= 12 ? 'md' : 'xl'}`;
  }

  if (OLD_MUTED.test(utility)) return utility.replace('bg-muted', 'bg-selected');
  const colour = COLOUR_UTILITY.exec(utility);
  if (!colour) return undefined;
  const [, prefix, name, opacity = ''] = colour;
  const entry = COLOURS[name];
  if (!entry) return undefined;
  // The caret of a field and the ring around it are the same white or black either way.
  if (name === 'ring') {
    if (prefix === 'bg') return 'bg-line-strong';
    if (prefix.startsWith('border')) return `${prefix}-fg`;
    return `${prefix}-primary${opacity}`;
  }
  if (prefix === 'accent') return 'accent-primary';
  if (prefix === 'bg') {
    if (entry.surface && !opacity && !variants) return entry.surface;
    return `bg-${entry.bg}${opacity}`;
  }
  // A focused field has a full border (2.8).
  if (name === 'foreground' && prefix.startsWith('border') && /focus/.test(variants)) return `${prefix}-fg`;
  if (prefix === 'text' || prefix === 'decoration' || prefix === 'placeholder')
    return `${prefix}-${entry.text}${opacity}`;
  return `${prefix}-${entry.other}${opacity}`;
}

/** Named sizes that bring their own weight, line and tracking. */
const DISPLAY = new Set(['text-title', 'text-dialog', 'text-page', 'text-hero']);

/**
 * One class string. Tokens keep their order and the white space between them. The sentence case
 * of the new headings needs no undoing of capitals, so the resets that went with `eyebrow` go.
 * @param {string} text
 */
export function rewriteClasses(text) {
  const tokens = text.split(/(\s+)/);
  const words = tokens.filter((t) => t.trim() !== '');
  const context = {
    mono: words.some((t) => t === 'font-mono'),
    eyebrow: words.includes('eyebrow'),
  };
  const out = tokens.map((token) => {
    if (token.trim() === '') return token;
    const { variants, important, utility } = parts(token);
    const next = renamed(utility, variants, context);
    if (next === undefined) return token;
    return next === null ? '' : `${variants}${important}${next}`;
  });
  const display = out.some((t) => DISPLAY.has(t));
  const kept = out.map((token) => {
    if (display && (token === 'font-semibold' || /^(leading|tracking)-/.test(token))) return '';
    if (context.eyebrow && (token === 'uppercase' || /^tracking-/.test(token) || token === 'font-semibold'))
      return '';
    return token;
  });
  if (kept.join('') === text) return text;
  // A dropped token leaves its white space behind: keep line breaks, join runs of blanks.
  return kept
    .join('')
    .replace(/[ \t]{2,}/g, (run, at, all) => (at > 0 && all[at - 1] !== '\n' ? ' ' : run))
    .replace(/^ (?=\S)/, text.startsWith(' ') ? ' ' : '')
    .replace(/ $/, text.endsWith(' ') ? ' ' : '');
}

/**
 * Whether a token proves that its file was not converted yet (R1): a name only the old palette
 * had. Never a radius, and not `card`, `primary`, `faint` or `muted`, which both have.
 */
function isOld(token) {
  const { utility } = parts(token);
  if (utility in ARBITRARY || utility in LAYERS) return true;
  if (/^(?:eyebrow|ease-standard|shadow-popover|duration-\d+|text-\[[0-9.]+px\])$/.test(utility)) return true;
  const colour = COLOUR_UTILITY.exec(utility);
  if (!colour || !(colour[2] in COLOURS)) return false;
  return colour[2] === 'code' ? colour[1] === 'bg' : colour[2] !== 'card';
}

/** Whether a string of code is a list of classes (a class attribute always is). */
function looksLikeClasses(text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  if (!words.every((w) => /^[!a-z0-9_\-:[\]()/.,%&='"*>@#+~$]+$/i.test(w) && !/[A-Z]/.test(w[0]))) return false;
  return words.some((w) => {
    const { utility } = parts(w);
    if (/^(?:bg|text|border|divide|ring|outline|from|via|to|accent|decoration|fill|stroke)-/.test(utility))
      return true;
    return words.length > 1 && /^(?:rounded|z-|shadow-|duration-|eyebrow$)/.test(utility);
  });
}

/** The ranges of a source that may hold class names: `{ from, to, sure }`. */
function ranges(source, path) {
  const out = [];
  if (path.endsWith('.svelte')) {
    const { parse } = require('svelte/compiler');
    const tree = parse(source, { modern: true });
    const visit = (node, sure) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const child of node) visit(child, sure);
        return;
      }
      if (typeof node.type === 'string') {
        if (node.type === 'StyleSheet' || node.type === 'Comment') return;
        if (node.type === 'Literal' && typeof node.value === 'string')
          out.push({ from: node.start + 1, to: node.end - 1, sure });
        else if (node.type === 'TemplateElement') out.push({ from: node.start, to: node.end, sure });
        else if (node.type === 'Attribute') {
          const classes = /class$/i.test(node.name);
          const values = Array.isArray(node.value) ? node.value : [node.value];
          for (const value of values) {
            if (value && value.type === 'Text') {
              if (classes) out.push({ from: value.start, to: value.end, sure: true });
            } else visit(value, classes);
          }
          return;
        } else if (node.type === 'ClassDirective') {
          // `class:name={…}`: the name itself.
          const at = source.indexOf(node.name, node.start);
          out.push({ from: at, to: at + node.name.length, sure: true });
          visit(node.expression, false);
          return;
        }
      }
      for (const key of Object.keys(node)) {
        if (key === 'start' || key === 'end' || key === 'loc' || key === 'type' || key === 'parent') continue;
        visit(node[key], sure);
      }
    };
    visit(tree.fragment, false);
    visit(tree.instance?.content, false);
    visit(tree.module?.content, false);
  } else {
    const ts = require('typescript');
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        out.push({ from: node.getStart(file) + 1, to: node.getEnd() - 1, sure: false });
      else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node))
        out.push({ from: node.getStart(file) + 1, to: node.getEnd() - 2, sure: false });
      else if (ts.isTemplateTail(node))
        out.push({ from: node.getStart(file) + 1, to: node.getEnd() - 1, sure: false });
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  // `in`-place order, each range once.
  const seen = new Set();
  return out
    .filter((r) => r.to > r.from && !seen.has(r.from) && seen.add(r.from))
    .sort((a, b) => a.from - b.from);
}

/**
 * The whole file. `left` names what needs a hand.
 * @param {string} source
 * @param {string} path
 */
export function rewriteSource(source, path) {
  const lists = ranges(source, path)
    .map(({ from, to, sure }) => ({ from, to, sure, text: source.slice(from, to) }))
    .filter((r) => r.sure || looksLikeClasses(r.text));
  const convert = lists.some((r) => r.text.split(/\s+/).some(isOld));
  let code = '';
  let at = 0;
  for (const { from, to, text } of convert ? lists : []) {
    if (from < at) continue;
    code += source.slice(at, from) + rewriteClasses(text);
    at = to;
  }
  code += source.slice(at);
  // Variables in <style>, `style:` values, CodeMirror themes and arbitrary values that stay.
  code = code.replace(/var\(--([a-z-]+)(?=[,)])/g, (all, name) => (name in VARIABLES ? `var(--${VARIABLES[name]}` : all));
  const left = [];
  code.split('\n').forEach((line, i) => {
    const hit =
      /(?:^|[\s"'`:])((?:bg|text|border|ring|from|to)-(?:white|black)(?:\/\S+)?|\S+-\[(?:#|rgb|hsl|color)[^\s"'`]*|shadow-\[[^\s"'`]*|text-\[[0-9.]+em\]|rounded-\[[^\s"'`]*|uppercase)(?=[\s"'`]|$)/.exec(
        line,
      ) ?? /(var\(--syn-(?:title|type|attr|tag|variable|meta)\))/.exec(line);
    if (hit) left.push(`${i + 1}: ${hit[1]}`);
  });
  return { code, left };
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(svelte|ts)$/.test(name) ? [path] : [];
  });
}

const SKIP = [join(app, 'src', 'lib', 'dev', 'mocks'), join(app, 'src', 'lib', 'ipc', 'bindings.ts')];

function main(argv) {
  const check = argv.includes('--check');
  const named = argv.filter((a) => !a.startsWith('--')).map((a) => resolve(a));
  const files = (named.length ? named : walk(join(app, 'src'))).filter((f) => !SKIP.some((s) => f.startsWith(s)));
  let changed = 0;
  for (const path of files) {
    const source = readFileSync(path, 'utf8');
    const { code, left } = rewriteSource(source, path);
    const shown = relative(root, path).split(sep).join('/');
    if (code !== source) {
      changed++;
      if (check) console.log(`would change ${shown}`);
      else writeFileSync(path, code);
    }
    for (const line of left) console.log(`by hand ${shown}:${line}`);
  }
  console.log(`ui-tokens: ${changed} of ${files.length} files${check ? ' would change' : ' changed'}`);
  if (check && changed > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
