// Who reads the page instead of seeing it: the names in the accessibility tree
// (docs/design/redesign/design-system.md 2.8). Every control and every mark that says something has
// one, and says it once.

const NAMED = new Set([
  'alertdialog',
  'button',
  'checkbox',
  'combobox',
  'dialog',
  'link',
  'listbox',
  'menu',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'meter',
  'option',
  'radio',
  'radiogroup',
  'searchbox',
  'slider',
  'switch',
  'tab',
  'tablist',
  'textbox',
  'tree',
  'treeitem',
]);

/**
 * What in the accessibility tree has no name or says it twice, how many of each role there are, and
 * the descriptions.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<{ problems: string[], counts: Record<string, number>, descriptions: string[] }>}
 */
export async function readNames(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Accessibility.enable');
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  const value = (v) => v?.value ?? '';
  const problems = [];
  const counts = {};
  for (const node of nodes) {
    if (node.ignored) continue;
    const role = value(node.role);
    if (role === 'image') counts.image = (counts.image ?? 0) + 1;
    if (!NAMED.has(role)) continue;
    counts[role] = (counts[role] ?? 0) + 1;
    if (value(node.name).trim() === '') problems.push(`a ${role} has no name`);
    // The name says it once: a description only adds to it.
    if (value(node.description) !== '' && value(node.description) === value(node.name))
      problems.push(`${role} "${value(node.name)}" says its name twice`);
  }
  return { problems, counts, descriptions: nodes.map((node) => value(node.description)) };
}
