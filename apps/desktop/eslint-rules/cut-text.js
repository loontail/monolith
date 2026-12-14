// `monolith/cut-text`: a plain text cut by `truncate` alone. The browser sets its ellipsis after the
// last character that fits, a space too ("browser …"); `CutText` (@monolith/design-system) sets it
// right after the last word. Precise, so it says nothing where CutText is no drop-in: only an
// element whose one child is a text (`{name}`, words, or a `<bdi>` of one: a path cut at its start)
// and that has no directive but `use:fullText`, whose work CutText's `tip` does.

/** "Button", "Menu.Item", "div". */
function nameOf(name) {
  if (name.type === 'SvelteMemberExpressionName') return `${nameOf(name.object)}.${name.property.name}`;
  return name.name;
}

/** Every string written inside an attribute's value. */
function* strings(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const part of node) yield* strings(part);
    return;
  }
  if (node.type === 'SvelteLiteral' || node.type === 'Literal') {
    if (typeof node.value === 'string') yield node.value;
    return;
  }
  if (node.type === 'TemplateElement') {
    yield node.value.cooked ?? node.value.raw;
    return;
  }
  for (const [key, child] of Object.entries(node))
    if (key !== 'parent' && key !== 'loc' && key !== 'range') yield* strings(child);
}

/** What an element holds, less the whitespace between tags and comments. */
const kids = (node) =>
  node.children.filter(
    (child) =>
      child.type !== 'SvelteHTMLComment' && !(child.type === 'SvelteText' && child.value.trim() === ''),
  );

/** One text: `{name}` or words. */
const text = (node) =>
  (node.type === 'SvelteMustacheTag' && node.kind === 'text') || node.type === 'SvelteText';

/** Directives CutText cannot take over; `use:fullText` it can (its `tip`). */
function bound(node) {
  return node.startTag.attributes.some(
    (a) =>
      a.type === 'SvelteAttachTag' ||
      (a.type === 'SvelteDirective' && !(a.kind === 'Action' && a.key.name.name === 'fullText')) ||
      a.type === 'SvelteSpecialDirective',
  );
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'suggestion',
    docs: { description: 'A plain text that may not fit is a CutText, its ellipsis against its words.' },
    schema: [],
    messages: {
      cut: '"truncate" on a plain text lets the browser set "…" after a space: use CutText (its `tip` for the whole text, `bind:cut` to know).',
      start:
        '"truncate" with [direction:rtl] on a plain text: use CutText at="start", which sets "…" right against the kept part.',
    },
  },
  create(context) {
    return {
      SvelteElement(node) {
        if (node.kind !== 'html' || nameOf(node.name) === 'bdi' || bound(node)) return;
        const classes = node.startTag.attributes.find(
          (a) => a.type === 'SvelteAttribute' && a.key.name === 'class',
        );
        const tokens = [...strings(classes?.value)].flatMap((value) => value.split(/\s+/));
        if (!tokens.includes('truncate')) return;
        const [only, ...more] = kids(node);
        if (!only || more.length > 0) return;
        if (text(only)) {
          context.report({ node: classes, messageId: tokens.includes('[direction:rtl]') ? 'start' : 'cut' });
          return;
        }
        if (only.type !== 'SvelteElement' || nameOf(only.name) !== 'bdi' || bound(only)) return;
        const [inner, ...rest] = kids(only);
        if (inner && rest.length === 0 && text(inner)) context.report({ node: classes, messageId: 'start' });
      },
    };
  },
};
