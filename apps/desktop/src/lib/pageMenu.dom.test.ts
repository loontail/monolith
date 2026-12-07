// A right click never shows the webview's own page menu over the app's own things; a component's
// menu acts first; a text field, a code editor, the terminal and selected text keep the engine's.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { quietPageMenu } from './pageMenu';

/** A right click at `el`: whether the engine's own menu would show (nothing prevented it). */
function rightClick(el: Element, init: MouseEventInit = {}): boolean {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...init });
  el.dispatchEvent(event);
  return !event.defaultPrevented;
}

const at = (name: string) => {
  const el = document.querySelector(`[data-testid="${name}"]`);
  if (!el) throw new Error(`no ${name}`);
  return el;
};

describe('the webview’s own menu', () => {
  let stop = () => {};

  beforeEach(() => {
    document.body.innerHTML = `
      <header data-testid="frame"><button data-testid="button">Files</button></header>
      <div data-testid="row" data-own-menu>A chat</div>
      <div class="select-text" data-testid="answer"><p data-testid="words">The window size goes to the console.</p><p data-testid="more">More.</p></div>
      <input data-testid="field" type="text" />
      <input data-testid="box" type="checkbox" />
      <textarea data-testid="composer"></textarea>
      <div contenteditable="true"><span data-testid="editable">edit</span></div>
      <div class="cm-editor"><div class="cm-line" data-testid="code">let a = 1;</div></div>
      <div class="xterm"><span data-testid="terminal">$ ls</span></div>`;
    at('row').addEventListener('contextmenu', (event) => event.preventDefault());
    stop = quietPageMenu(window, false);
  });

  afterEach(() => {
    stop();
    window.getSelection()?.removeAllRanges();
    document.body.innerHTML = '';
  });

  it('never shows over the frame, a control or an island’s words', () => {
    expect(rightClick(at('frame'))).toBe(false);
    expect(rightClick(at('button'))).toBe(false);
    expect(rightClick(at('words'))).toBe(false);
    expect(rightClick(at('box'))).toBe(false);
  });

  it('leaves a component’s own menu to act first', () => {
    let seen = false;
    window.addEventListener('contextmenu', (event) => (seen = event.defaultPrevented), { once: true });
    expect(rightClick(at('row'))).toBe(false);
    expect(seen).toBe(true);
  });

  it('shows where text is edited: a field, a text area, editable text, a code editor, the terminal', () => {
    for (const name of ['field', 'composer', 'editable', 'code', 'terminal'])
      expect(rightClick(at(name)), name).toBe(true);
  });

  it('shows over text the user selected, in the same selectable text, and nowhere else', () => {
    const range = document.createRange();
    range.selectNodeContents(at('words'));
    window.getSelection()?.addRange(range);
    expect(rightClick(at('words'))).toBe(true);
    expect(rightClick(at('more'))).toBe(true);
    expect(rightClick(at('button'))).toBe(false);
  });

  it('lets Shift with the right click through for the inspector in a development build only', () => {
    expect(rightClick(at('frame'), { shiftKey: true })).toBe(false);
    stop();
    stop = quietPageMenu(window, true);
    expect(rightClick(at('frame'), { shiftKey: true })).toBe(true);
    expect(rightClick(at('frame'))).toBe(false);
  });

  it('stops', () => {
    stop();
    stop = () => {};
    expect(rightClick(at('frame'))).toBe(true);
  });
});
