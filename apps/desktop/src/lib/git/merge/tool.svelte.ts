// The merge tool's three editors and what they share: A and B read only, the output to edit, the
// conflict the tool is at, and what is picked of each. Ticks in A or B go to the output as one of its
// changes (Ctrl+Z takes them back); the output's blocks tell A and B what is picked. The three
// scroll in step: between two conflicts each goes the same share of its own way.

import { history, historyKeymap, defaultKeymap, redo } from '@codemirror/commands';
import { indentUnit, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, Text, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightSpecialChars, keymap } from '@codemirror/view';
import { untrack } from 'svelte';
import { onLook } from '$lib/theme.svelte';
import { gap, numbers } from '$lib/workspace/editor/gutters';
import { languageFor, loadLanguage } from '$lib/workspace/editor/languages';
import { pageNonce } from '$lib/workspace/editor/setup';
import { appHighlight, darkExtension, editorTheme, textTheme } from '$lib/workspace/editor/theme';
import { hasMarkers } from '../conflict/markers';
import {
  follow,
  keptText,
  NO_PICKS,
  outputOf,
  sizeOf,
  toggleHunk,
  toggleLine,
  wholeSide,
  type Anchor,
  type KeptTool,
  type MergeModel,
  type Picks,
  type Side,
} from './model';
import { blocksField, goTo, isHole, outputExtension, pick, type Block, type OutputWords } from './output';
import { hunkBottom, hunkTop, setPicks, sideExtension, type SideHost } from './side';
import { mergeTheme } from './theme';

/** What the tool's editors say of themselves. */
export interface ToolWords extends OutputWords {
  /** Each editor's name for a screen reader. */
  label(which: Side | 'out'): string;
  lineLabel(line: number): string;
}

export interface ToolHosts {
  readonly a: HTMLElement;
  readonly b: HTMLElement;
  readonly out: HTMLElement;
}

type Which = 0 | 1 | 2;

/** Space over a conflict when the tool goes to it, px. */
const ABOVE = 40;
/** How long the three scroll by themselves after the tool went to a conflict, ms. */
const QUIET_MS = 300;

export class MergeTool {
  model = $state.raw<MergeModel | null>(null);
  blocks = $state.raw<readonly Block[]>([]);
  current = $state(0);
  /** Conflict markers are in the output (none is a hole). */
  markers = $state(false);

  readonly holes = $derived(this.blocks.flatMap((b, i) => (isHole(b) ? [i] : [])));
  /** What is kept of the tool as it opened over the file, before anything was picked or typed. */
  untouched = '';
  /** Something was picked or typed. */
  touched = $state(false);

  #a: EditorView | null = null;
  #b: EditorView | null = null;
  #out: EditorView | null = null;
  #unlook: (() => void) | null = null;
  #sizes: ResizeObserver | null = null;
  /** Until when scrolling is the tool's own going to a conflict. */
  #quietUntil = 0;
  /** Where a follower was scrolled to: its own scroll event is not a lead. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #expected = new Map<HTMLElement, number>();
  readonly #words: ToolWords;
  readonly #heads: (target: HTMLElement, side: Side, index: number) => () => void;
  readonly #changed: (kept: string) => void;

  constructor(
    words: ToolWords,
    heads: (target: HTMLElement, side: Side, index: number) => () => void,
    changed: (kept: string) => void,
  ) {
    this.#words = words;
    this.#heads = heads;
    this.#changed = changed;
  }

  picksOf(index: number): Picks {
    return this.blocks[index]?.picks ?? NO_PICKS;
  }

  /** The three editors over a file's model; `kept`: what was picked and typed over this version. */
  open(model: MergeModel, hosts: ToolHosts, name: string, kept: KeptTool | null): void {
    this.close();
    this.model = model;
    const dark = new Compartment();
    const language = new Compartment();
    const nonce = pageNonce();
    const common = (which: Side | 'out'): Extension[] => [
      nonce ? EditorView.cspNonce.of(nonce) : [],
      EditorView.contentAttributes.of({ 'aria-label': this.#words.label(which) }),
      EditorView.editorAttributes.of({ class: `cm-mergeSide-${which}` }),
      numbers(),
      gap(),
      highlightSpecialChars(),
      drawSelection(),
      indentUnit.of('  '),
      syntaxHighlighting(appHighlight),
      language.of([]),
      dark.of(darkExtension()),
      textTheme,
      editorTheme,
      mergeTheme,
    ];
    const side = (which: Side): EditorView => {
      const host: SideHost = {
        side: which,
        hunks: model.conflicts.map((c) => c[which]),
        head: (target, index) => this.#heads(target, which, index),
        toggleLine: (index, line) => this.toggleLine(which, index, line),
        toggleHunk: (index) => this.toggleHunk(which, index),
        lineLabel: (line) => this.#words.lineLabel(line + 1),
      };
      const text = model[which];
      const doc = Text.of(text.ends || text.lines.length === 0 ? [...text.lines, ''] : [...text.lines]);
      const state = EditorState.create({ doc, extensions: [sideExtension(host), ...common(which)] });
      return new EditorView({ state, parent: hosts[which] });
    };
    this.#a = side('a');
    this.#b = side('b');
    const fresh = outputOf(model, []);
    const freshDoc = Text.of([...fresh.lines]);
    const at = (line: number) => (line < freshDoc.lines ? freshDoc.line(line + 1).from : freshDoc.length);
    const freshBlocks: Block[] = fresh.blocks.map((b) => ({
      from: at(b.from),
      to: at(b.to),
      picks: NO_PICKS,
      typed: false,
    }));
    this.untouched = keptText({ text: freshDoc.toString(), blocks: freshBlocks });
    const doc = kept ? Text.of(kept.text.split('\n')) : freshDoc;
    const blocks: Block[] = kept ? [...kept.blocks] : freshBlocks;
    this.touched = kept !== null && keptText(kept) !== this.untouched;
    const state = EditorState.create({
      doc,
      extensions: [
        ...common('out'),
        history(),
        outputExtension(model, blocks, this.#words),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          { key: 'Mod-Shift-z', run: redo, preventDefault: true },
        ]),
        EditorView.updateListener.of((u) => {
          const now = u.state.field(blocksField);
          if (now !== u.startState.field(blocksField) || u.docChanged)
            this.#follow(u.state, now, u.docChanged);
        }),
      ],
    });
    const out = new EditorView({ state, parent: hosts.out });
    this.#out = out;
    this.blocks = blocks;
    this.current = 0;
    this.#tellSides();
    this.#markers(state);
    // The heads stand after the numbers, however far a long line scrolls the text sideways.
    const sizes = new ResizeObserver(() => {
      for (const view of this.#views()) {
        const gutters = view.dom.querySelector<HTMLElement>('.cm-gutters');
        view.dom.style.setProperty('--merge-gutters', `${gutters?.offsetWidth ?? 0}px`);
      }
    });
    for (const view of this.#views()) {
      view.scrollDOM.addEventListener('scroll', this.#onscroll, { passive: true });
      const gutters = view.dom.querySelector('.cm-gutters');
      if (gutters) sizes.observe(gutters);
    }
    this.#sizes = sizes;
    this.#unlook = onLook(() => {
      for (const view of this.#views()) {
        view.dispatch({ effects: dark.reconfigure(darkExtension()) });
        view.requestMeasure();
      }
    });
    // Colours of the language, once it is there.
    const found = languageFor(name);
    if (found)
      void loadLanguage(found).then((support) => {
        if (!support || this.#out !== out) return;
        for (const view of this.#views()) view.dispatch({ effects: language.reconfigure(support) });
      });
  }

  close(): void {
    for (const view of this.#views()) {
      view.scrollDOM.removeEventListener('scroll', this.#onscroll);
      view.destroy();
    }
    this.#a = this.#b = this.#out = null;
    this.#unlook?.();
    this.#unlook = null;
    this.#sizes?.disconnect();
    this.#sizes = null;
    this.#expected.clear();
  }

  #views(): EditorView[] {
    return [this.#a, this.#b, this.#out].filter((v): v is EditorView => v !== null);
  }

  /** The output changed: what is picked shows in A and B, and what the tool holds is kept. */
  #follow(state: EditorState, blocks: readonly Block[], docChanged: boolean): void {
    untrack(() => {
      this.blocks = blocks;
      this.#tellSides();
      if (docChanged) this.#markers(state);
      const kept = keptText({ text: state.doc.toString(), blocks });
      this.touched = kept !== this.untouched;
      this.#changed(kept);
    });
  }

  #markers(state: EditorState): void {
    this.markers = this.holes.length === 0 && hasMarkers(state.doc.toString());
  }

  #tellSides(): void {
    const effects = setPicks.of({ picks: this.blocks.map((b) => b.picks), current: this.current });
    for (const view of [this.#a, this.#b]) view?.dispatch({ effects });
  }

  // ---- What is picked ----

  #pick(next: readonly (readonly [number, Picks])[]): void {
    const model = this.model;
    const out = this.#out;
    if (!model || !out || next.length === 0) return;
    pick(out, model, next);
  }

  toggleHunk(side: Side, index: number): void {
    const hunk = this.model?.conflicts[index]?.[side];
    if (!hunk) return;
    this.#at(index);
    this.#pick([[index, toggleHunk(this.picksOf(index), side, sizeOf(hunk))]]);
  }

  toggleLine(side: Side, index: number, line: number): void {
    if (!this.model?.conflicts[index]) return;
    this.#at(index);
    this.#pick([[index, toggleLine(this.picksOf(index), side, line)]]);
  }

  /** Every conflict takes one side's hunk whole: one change, one Undo. */
  takeAll(side: Side): void {
    const model = this.model;
    if (!model) return;
    this.#pick(model.conflicts.map((c, i) => [i, wholeSide(side, sizeOf(c[side]))] as const));
  }

  // ---- Where the tool is ----

  /** The conflict the tool is at, without moving anything. */
  #at(index: number): void {
    if (index === this.current) return;
    this.current = index;
    if (this.#out) goTo(this.#out, index);
    this.#tellSides();
  }

  /** Goes to a conflict: the three show it at their top; `focus`: the output's caret in it. */
  go(index: number, focus = false): void {
    const model = this.model;
    const out = this.#out;
    if (!model || !out || model.conflicts.length === 0) return;
    const n = model.conflicts.length;
    const to = ((index % n) + n) % n;
    this.current = to;
    goTo(out, to, focus);
    this.#tellSides();
    const conflict = model.conflicts[to];
    const block = out.state.field(blocksField)[to];
    if (!conflict || !block) return;
    const scroll = (view: EditorView | null, pos: number) =>
      view?.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: ABOVE }) });
    const start = (view: EditorView | null, hunk: { from: number }) => {
      const doc = view?.state.doc;
      return doc ? (hunk.from < doc.lines ? doc.line(hunk.from + 1).from : doc.length) : 0;
    };
    this.#quietUntil = performance.now() + QUIET_MS;
    scroll(this.#a, start(this.#a, conflict.a));
    scroll(this.#b, start(this.#b, conflict.b));
    scroll(out, block.from);
    if (focus) out.focus();
  }

  /** The next conflict down (`1`) or up (`-1`). */
  step(by: 1 | -1): void {
    this.go(this.current + by);
  }

  // ---- What it holds ----

  /** The output in the file's own line breaks. */
  text(): string | null {
    const out = this.#out;
    const model = this.model;
    if (!out || !model) return null;
    const text = out.state.doc.toString();
    return model.eol === '\n' ? text : text.replaceAll('\n', model.eol);
  }

  focusOutput(): void {
    this.#out?.focus();
  }

  // ---- In step ----

  /** Each conflict's top and bottom in the three, with their starts and ends. */
  #anchors(): Anchor[] {
    const [a, b, out] = [this.#a, this.#b, this.#out];
    const model = this.model;
    if (!a || !b || !out || !model) return [];
    const blocks = out.state.field(blocksField);
    const anchors: Anchor[] = [[0, 0, 0]];
    model.conflicts.forEach((c, i) => {
      const block = blocks[i];
      if (!block) return;
      const top = out.lineBlockAt(block.from).top;
      const bottom = block.to > block.from ? out.lineBlockAt(Math.max(block.from, block.to - 1)).bottom : top;
      anchors.push([hunkTop(a, c.a), hunkTop(b, c.b), top]);
      anchors.push([hunkBottom(a, c.a), hunkBottom(b, c.b), bottom]);
    });
    anchors.push([a.contentHeight, b.contentHeight, out.contentHeight]);
    // Each column goes down: a later anchor is never above an earlier one.
    for (let i = 1; i < anchors.length; i++) {
      const [x, y, z] = anchors[i] as Anchor;
      const [px, py, pz] = anchors[i - 1] as Anchor;
      anchors[i] = [Math.max(x, px), Math.max(y, py), Math.max(z, pz)];
    }
    return anchors;
  }

  readonly #onscroll = (event: Event): void => {
    const dom = event.currentTarget as HTMLElement;
    const views = [this.#a, this.#b, this.#out];
    const which = views.findIndex((v) => v?.scrollDOM === dom);
    // The three go to a conflict each by itself: none leads the others meanwhile.
    if (which < 0 || performance.now() < this.#quietUntil) return;
    const expected = this.#expected.get(dom);
    if (expected !== undefined && Math.abs(dom.scrollTop - expected) < 2) {
      this.#expected.delete(dom);
      return;
    }
    this.#expected.delete(dom);
    const anchors = this.#anchors();
    if (anchors.length === 0) return;
    const places = follow(anchors, which as Which, dom.scrollTop);
    views.forEach((view, k) => {
      if (!view || k === which) return;
      const to = Math.round(places[k] ?? 0);
      const max = view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight;
      const target = Math.max(0, Math.min(max, to));
      if (Math.abs(view.scrollDOM.scrollTop - target) < 1) return;
      this.#expected.set(view.scrollDOM, target);
      view.scrollDOM.scrollTop = target;
    });
  };
}
