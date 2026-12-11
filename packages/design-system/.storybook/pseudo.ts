// States a story shows without a pointer or keys on it: hover, pressed (active), the focus (a field
// draws it whoever put it there), what holds the focus (focus-within), the keys' focus.
// Each rule of the page's stylesheets that names `:hover`, `:active`, `:focus`, `:focus-within` or
// `:focus-visible` gets a twin that names a class in its place (`.pseudo-hover`, `.pseudo-active`,
// `.pseudo-focus`, `.pseudo-focus-within`, `.pseudo-focus-visible`), and a story's `pseudo`
// parameter puts the class on the elements it names:
//
//   parameters: { pseudo: { hover: '[data-slot="button"]', active: ['#save'], 'focus-visible': 'button' } }
//
// or, as the app's gallery marks them, an element names its own (`data-force="hover active"`), or
// those its `data-force-on` selector finds inside it:
//
//   <Button data-force="hover">Hover</Button>
//   <Field data-force="focus-visible" data-force-on="input">…</Field>
//
// A rule whose state stands inside `:not(…)` gets no twin: the twin would hold for every element
// without the class. The keys' focus also marks the root as the keys do (`data-keys`), or no ring
// is drawn.

/** The states a story may force, by the class that stands in for each. */
export const PSEUDO_STATES = {
  hover: 'pseudo-hover',
  active: 'pseudo-active',
  focus: 'pseudo-focus',
  'focus-within': 'pseudo-focus-within',
  'focus-visible': 'pseudo-focus-visible',
} as const;
export type PseudoState = keyof typeof PSEUDO_STATES;
/** What a story asks for: per state, the selectors (inside the story) of what is in it. */
export type PseudoParameter = Partial<Record<PseudoState, string | readonly string[]>>;

// A state is a pseudo-class, never the escaped colon of a class's name: an arbitrary variant's class
// names its own (`.\[\&\[data-highlighted\]\:is\(\:hover\)\]\:bg-hover`) and one that stacks
// variants names its states (`.keys\:focus-visible\:bg-hover:focus-visible` names one, at its end).
const STATE = /(?<!\\):(?:focus-visible|focus-within|focus|hover|active)(?![\w-])/;
const UNDER_NOT = /(?<!\\):not\([^()]*(?<!\\):(?:focus-visible|focus-within|focus|hover|active)(?![\w-])/;

/** The selector text of a rule, its states as the classes. */
function twinText(text: string): string {
  return text
    .replace(/(?<!\\):focus-visible(?![\w-])/g, `.${PSEUDO_STATES['focus-visible']}`)
    .replace(/(?<!\\):focus-within(?![\w-])/g, `.${PSEUDO_STATES['focus-within']}`)
    .replace(/(?<!\\):focus(?![\w-])/g, `.${PSEUDO_STATES.focus}`)
    .replace(/(?<!\\):hover(?![\w-])/g, `.${PSEUDO_STATES.hover}`)
    .replace(/(?<!\\):active(?![\w-])/g, `.${PSEUDO_STATES.active}`);
}

/** Sheets already twinned, with how many rules they had then. */
const done = new WeakMap<CSSStyleSheet, number>();

/** Adds the twins to the rules of one list (a sheet, a layer, a media block), depth first. */
function twinRules(list: CSSRuleList, insert: (text: string, at: number) => void): void {
  for (let i = list.length - 1; i >= 0; i--) {
    const rule = list[i];
    if (!rule) continue;
    if (rule instanceof CSSStyleRule) {
      const text = rule.cssText;
      if (!STATE.test(text) || UNDER_NOT.test(text) || text.includes('.pseudo-')) continue;
      try {
        insert(twinText(text), i + 1);
      } catch {
        // A selector the browser does not take twice: that state is not forced here.
      }
    } else if ('cssRules' in rule && rule instanceof CSSGroupingRule) {
      twinRules(rule.cssRules, (text, at) => rule.insertRule(text, at));
    }
  }
}

/** Twins the states of every stylesheet of the page that is not twinned yet (or grew since). */
export function twinStates(doc: Document = document): void {
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (done.get(sheet) === rules.length) continue;
    twinRules(rules, (text, at) => sheet.insertRule(text, at));
    done.set(sheet, sheet.cssRules.length);
  }
}

const isState = (name: string): name is PseudoState => Object.hasOwn(PSEUDO_STATES, name);

/**
 * Puts the states a story asks for (`pseudo`, and its elements' `data-force`) on the elements under
 * `root`; returns what takes them away.
 */
export function forceStates(root: HTMLElement, pseudo: PseudoParameter | undefined): () => void {
  const marked: [Element, string][] = [];
  const mark = (el: Element, state: PseudoState) => {
    el.classList.add(PSEUDO_STATES[state]);
    marked.push([el, PSEUDO_STATES[state]]);
  };
  for (const [state, selectors] of Object.entries(pseudo ?? {}) as [
    PseudoState,
    string | readonly string[],
  ][]) {
    for (const selector of typeof selectors === 'string' ? [selectors] : selectors)
      for (const el of root.querySelectorAll(selector)) mark(el, state);
  }
  let keys = pseudo?.['focus-visible'] !== undefined;
  for (const el of root.querySelectorAll('[data-force]')) {
    const states = (el.getAttribute('data-force') ?? '').split(/\s+/).filter(isState);
    const on = el.getAttribute('data-force-on');
    const targets = on ? Array.from(el.querySelectorAll(on)) : [el];
    for (const state of states) for (const target of targets) mark(target, state);
    if (states.includes('focus-visible')) keys = true;
  }
  if (marked.length === 0) return () => {};
  twinStates(root.ownerDocument);
  const html = root.ownerDocument.documentElement;
  if (keys) html.setAttribute('data-keys', '');
  return () => {
    for (const [el, name] of marked) el.classList.remove(name);
    if (keys) html.removeAttribute('data-keys');
  };
}
