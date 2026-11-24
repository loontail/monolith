// A file's outline from its Lezer syntax tree (W4-05; ide-program §1 row 9): the definitions
// and headings of the file on screen, for quick open's `@`. No language server is involved
// (W4-10 adds its symbols); a language without a Lezer grammar, and the plain band, have none.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { OutlineItem } from '../outline';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];
type NodeAt = Pick<SyntaxNode, 'from'>;

/** The whole file is parsed for at most this long; a longer file shows what was parsed. */
const PARSE_MS = 150;
/** Items listed at most. */
const MAX_ITEMS = 5_000;
/** The longest name shown. */
const MAX_NAME = 120;

/** Node types that define something, by grammar, and the child that names it. */
const NAMES: Readonly<Record<string, readonly string[]>> = {
  // Rust
  FunctionItem: ['BoundIdentifier'],
  StructItem: ['TypeIdentifier'],
  EnumItem: ['TypeIdentifier'],
  UnionItem: ['TypeIdentifier'],
  TraitItem: ['TypeIdentifier'],
  TypeItem: ['TypeIdentifier'],
  ModItem: ['BoundIdentifier'],
  ConstItem: ['BoundIdentifier'],
  StaticItem: ['BoundIdentifier'],
  MacroDefinition: ['Identifier'],
  // JavaScript, TypeScript, Java
  FunctionDeclaration: ['VariableDefinition'],
  ClassDeclaration: ['VariableDefinition', 'Definition', 'Name'],
  InterfaceDeclaration: ['TypeDefinition', 'Definition', 'Name'],
  TypeAliasDeclaration: ['TypeDefinition'],
  EnumDeclaration: ['TypeDefinition', 'Definition', 'Name'],
  MethodDeclaration: ['PropertyDefinition', 'PrivatePropertyDefinition', 'Definition', 'Name'],
  ConstructorDeclaration: ['Definition'],
  // Python, PHP
  FunctionDefinition: ['VariableName', 'Name'],
  ClassDefinition: ['VariableName'],
  // Go
  FunctionDecl: ['DefName'],
  MethodDecl: ['FieldName'],
  TypeSpec: ['DefName'],
  // C and C++
  ClassSpecifier: ['TypeIdentifier'],
  StructSpecifier: ['TypeIdentifier'],
  EnumSpecifier: ['TypeIdentifier'],
  NamespaceDefinition: ['Identifier'],
};

/** Parents whose `VariableDeclaration`s are top level (an exported one too). */
const TOP = new Set(['Script', 'ExportDeclaration']);

function childNamed(node: SyntaxNode, names: readonly string[]): SyntaxNode | null {
  for (let c = node.firstChild; c; c = c.nextSibling) if (names.includes(c.name)) return c;
  return null;
}

/** The name of a C or C++ function: the identifier inside its declarator. */
function declaratorName(node: SyntaxNode): SyntaxNode | null {
  const fn =
    node.getChild('FunctionDeclarator') ?? node.getChild('PointerDeclarator')?.getChild('FunctionDeclarator');
  return fn ? childNamed(fn, ['Identifier', 'FieldIdentifier', 'ScopedIdentifier']) : null;
}

/** The outline of a file, in document order, with nesting depth. */
export function outlineOf(state: EditorState): OutlineItem[] {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS) ?? syntaxTree(state);
  const items: OutlineItem[] = [];
  // How many outlined nodes are open around the one at hand.
  const open: string[] = [];
  const add = (node: NodeAt, text: string, depth = open.length) => {
    const name = text.replace(/\s+/gu, ' ').trim().slice(0, MAX_NAME);
    if (name && items.length < MAX_ITEMS)
      items.push({ name, line: state.doc.lineAt(node.from).number, depth });
  };
  tree.iterate({
    enter: (ref) => {
      const heading = /^(?:ATX|Setext)Heading(\d)$/u.exec(ref.name);
      if (heading) {
        const line = state.doc.lineAt(ref.from).text;
        add(ref, line.replace(/^\s*#+\s*|\s*#+\s*$/gu, ''), Number(heading[1]) - 1);
        return false;
      }
      if (ref.name === 'ImplItem') {
        const body = ref.node.getChild('DeclarationList');
        add(ref, state.sliceDoc(ref.from, body?.from ?? state.doc.lineAt(ref.from).to));
        open.push(`${ref.name}:${ref.from}`);
        return true;
      }
      if (ref.name === 'VariableDeclaration' && TOP.has(ref.node.parent?.name ?? '')) {
        for (const def of ref.node.getChildren('VariableDefinition'))
          add(def, state.sliceDoc(def.from, def.to));
        return true;
      }
      const names = NAMES[ref.name];
      if (!names) return true;
      const named = childNamed(ref.node, names) ?? declaratorName(ref.node);
      if (!named) return true;
      add(ref, state.sliceDoc(named.from, named.to));
      open.push(`${ref.name}:${ref.from}`);
      return true;
    },
    leave: (ref) => {
      if (open.at(-1) === `${ref.name}:${ref.from}`) open.pop();
    },
  });
  return items;
}
