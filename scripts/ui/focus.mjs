// Scenes of the focus's look: a click, or a focus a script gives (a dialog's first button, the
// button a view hands it to, a menu's row), draws no ring; the keys draw a quiet one in the focus
// colour, in the element's own corners; a scroll region never has one, nor a list whose row shows
// the focus, while a list whose rows show only the selection keeps its own; a focused field's border
// is one step over its edge; a lit row of a menu, a pick list or the editor's completions is rounded
// inside the panel; a name or value edited in place looks as its text did, and a press beside it
// keeps the edit. Each fails the run when it does not hold.

import { checked, chatBox, findInChat, openPanel, openRefs, pause, same } from './lib.mjs';

const CHAT = 'ref,open:done,tabs:git=atlas+chat';

/** The outline of what has the focus, and of the transcript's scroller: `none`, or width and colour. */
const rings = (page) =>
  page.evaluate(() => {
    const ring = (el) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      return s.outlineStyle === 'none' || parseFloat(s.outlineWidth) === 0 ? 'none' : `${s.outlineWidth} ${s.outlineColor}`;
    };
    const log = document.querySelector('[role="log"][aria-label="Conversation"]');
    return { focus: ring(document.activeElement), log: ring(log), at: document.activeElement?.tagName ?? null };
  });

/** The colour `--focus` (or another token) is where `selector` stands. */
const token = (page, name, selector = 'body') =>
  page.evaluate(
    ([n, sel]) => {
      const probe = document.querySelector(sel)?.appendChild(document.createElement('span'));
      if (!probe) return null;
      probe.style.color = `var(--${n})`;
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    },
    [name, selector],
  );

const noRing = async (page, what) => {
  const now = await rings(page);
  same(`${what}: the ring of the focus (${now.at})`, now.focus, 'none');
};

export const scenes = {
  // A click in the transcript, then Ctrl+C and PageDown, leaves no frame around it or its message.
  'look-transcript': checked('look-transcript', CHAT, async (page) => {
    const log = page.locator('[role="log"][aria-label="Conversation"]');
    await log.waitFor();
    await pause(page, 500);
    const box = await log.boundingBox();
    if (!box) throw new Error('no transcript');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await page.keyboard.press('Control+C');
    await page.keyboard.press('PageDown');
    await pause(page, 200);
    const now = await rings(page);
    same('the transcript after a click and keys', [now.log, now.focus], ['none', 'none']);
    const edge = () => log.evaluate((el) => {
      const style = getComputedStyle(el);
      return matchMedia('(forced-colors: active)').matches
        ? style.borderInlineStartWidth === '2px'
        : style.boxShadow.includes('inset') && style.boxShadow.includes('2px 0px');
    });
    same('no mark after a click', await edge(), false);
    // Start the Tab step on the preceding control even when the click landed on a message.
    await log.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    same('Tab reaches the transcript', await log.evaluate((el) => el === document.activeElement), true);
    same('the transcript shows the keyboard focus at its edge', await edge(), true);
    await page.keyboard.press('Tab');
    same('the mark leaves with the focus', await edge(), false);
  }),

  // A line of work, a step on it and its "Show all" clicked show no ring.
  'look-work-click': checked('look-work-click', 'ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    const log = page.locator('[role="log"][aria-label="Conversation"]');
    const line = await findInChat(page, log.locator('[data-work-line][aria-expanded="false"]'));
    await line.click();
    await pause(page, 300);
    await noRing(page, 'a line of work after a click');
    const step = log.locator('[data-step="bash"] [data-step-toggle]').last();
    await step.click();
    await pause(page, 300);
    await noRing(page, 'a step after a click');
    await log.locator('[data-step-more]').last().click();
    await pause(page, 300);
    await noRing(page, 'a step’s Show all after a click');
  }),

  // The composer's border with the focus of a click is a step over its edge, the focus colour where
  // the keys brought the focus back; never the text colour.
  'look-composer': checked('look-composer', CHAT, async (page) => {
    const border = () => page.locator('[data-composer]').evaluate((el) => getComputedStyle(el).borderTopColor);
    await chatBox(page).click();
    await pause(page, 200);
    same('the composer’s border after a click', await border(), await token(page, 'edge-focus', '[data-composer]'));
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await pause(page, 200);
    same('the focus is back in the composer', await chatBox(page).evaluate((el) => el === document.activeElement), true);
    same('its border from the keys', await border(), await token(page, 'focus', '[data-composer]'));
  }),

  // A row of the Files tree clicked shows no ring; the arrows show a quiet one.
  'look-tree': checked('look-tree', 'ref,open:done,tabs:git=atlas+chat,panel:files', async (page) => {
    await openPanel(page, 'files');
    const row = page.locator('[data-files-panel] [data-file-row]').first();
    await row.waitFor();
    await row.click();
    await pause(page, 200);
    await noRing(page, 'a row of the tree after a click');
    await page.keyboard.press('ArrowDown');
    await pause(page, 200);
    const now = await rings(page);
    same('a row of the tree from the keys', now.focus, `1px ${await token(page, 'focus', '[data-files-panel]')}`);
    await pause(page, 200);
  }),

  // The Git tab's lists walked by the keys: the refs' cursor row has the ring, not the list around
  // it; the commits, whose rows show only the selection, keep the list's own.
  'look-lists': checked('look-lists', 'ref,open:working,tabs:git=atlas', async (page) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await pause(page, 700);
    // The refs, in the head's Filters.
    await openRefs(page);
    const ref = page.locator('[data-ref-row]').first();
    await ref.waitFor();
    await ref.click();
    await page.keyboard.press('ArrowDown');
    await pause(page, 200);
    const focus = `1px ${await token(page, 'focus', '[data-git-tab]')}`;
    const refs = await page.evaluate(() => {
      const ring = (el) => {
        const s = el && getComputedStyle(el);
        return !s || s.outlineStyle === 'none' ? 'none' : `${s.outlineWidth} ${s.outlineColor}`;
      };
      return [
        document.activeElement?.getAttribute('role'),
        ring(document.activeElement),
        ring(document.querySelector('[data-ref-row][data-cursor]')),
      ];
    });
    same('the refs from the keys: the list, its ring, the row’s', refs, ['listbox', 'none', focus]);
    // The list of commits has the focus itself; its cursor is the selected row, only lit.
    await page.keyboard.press('Escape');
    await pause(page, 200);
    await page.locator('[data-git-rows]').focus();
    await page.keyboard.press('ArrowDown');
    await pause(page, 200);
    const graph = await page.evaluate(() => {
      const el = document.activeElement;
      const s = getComputedStyle(el);
      return [
        document.documentElement.hasAttribute('data-keys'),
        el?.hasAttribute('data-git-rows'),
        s.outlineStyle === 'none' ? 'none' : `${s.outlineWidth} ${s.outlineColor}`,
        !!document.querySelector('[data-git-row][aria-selected="true"]'),
      ];
    });
    same('the commits from the keys: keys, the list, its ring, a row lit', graph, [true, true, focus, true]);
  }),

  // The grid of a file's bytes walked by the keys keeps its own quiet ring: its byte is only lit.
  'look-hex': checked('look-hex', 'demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const link = page.locator('[data-path-link]').filter({ hasText: 'docs/previews/tool.bin' });
    await (await findInChat(page, link)).click();
    const byte = page.locator('[data-hex-viewer] [data-byte="20"]').first();
    await byte.waitFor({ timeout: 15_000 });
    await pause(page, 500);
    await byte.click();
    await pause(page, 200);
    await noRing(page, 'the bytes after a click');
    await page.keyboard.press('ArrowRight');
    await pause(page, 200);
    const now = await rings(page);
    const role = await page.evaluate(() => document.activeElement?.getAttribute('role'));
    same('the bytes from the keys: the grid, its ring', [role, now.focus], [
      'grid',
      `1px ${await token(page, 'focus', '[data-hex-viewer]')}`,
    ]);
  }),

  // F2 on a row of the Files tree: the name becomes the field in its colour, on the row's ground,
  // and a press in the row beside it keeps the edit.
  'look-tree-rename': checked(
    'look-tree-rename',
    'ref,open:done,tabs:git=atlas+chat,panel:files',
    async (page) => {
      await openPanel(page, 'files');
      const row = page.locator('[data-files-panel] [data-file-row]').nth(1);
      await row.waitFor();
      await row.click();
      await pause(page, 200);
      const look = (el) => {
        const item = el.closest('[role="treeitem"]');
        return [getComputedStyle(el).color, getComputedStyle(item).backgroundColor];
      };
      const before = await row.locator('span.truncate').first().evaluate(look);
      await page.keyboard.press('F2');
      const field = page.locator('[data-files-panel] [data-tree-edit] [data-inline-input]');
      await field.waitFor();
      await pause(page, 400);
      same('the name as a field: its colour, the row’s ground', await field.evaluate(look), before);
      const box = await page.locator('[data-files-panel] [data-tree-edit]').boundingBox();
      await page.mouse.click(box.x + box.width - 16, box.y + box.height / 2);
      await pause(page, 500);
      same(
        'the edit after a press in the row beside the name',
        await field.evaluate((el) => document.activeElement === el),
        true,
      );
    },
  ),

  // The button the Agents panel hands the focus to after a click on a row shows no ring.
  'look-agents': checked('look-agents', 'ref,open:working,tabs:git=atlas+chat,panel:agents', async (page) => {
    const row = page.locator('[data-panel="agents"] [data-agent-row]').first();
    await row.waitFor();
    await row.click();
    await page.locator('[data-panel="agents"] [data-agents-back]').waitFor();
    await pause(page, 300);
    await noRing(page, 'what the view gave the focus to after a click on a row');
  }),

  // A dialog opened with the mouse gives its Cancel the focus, without a ring.
  'look-dialog': checked('look-dialog', 'demo,queued,open:m1', async (page) => {
    await pause(page, 900);
    await page.getByRole('button', { name: 'Chat menu' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Archive/ }).click();
    await page.locator('[role="dialog"], [role="alertdialog"]').first().waitFor();
    await pause(page, 400);
    await noRing(page, 'the dialog’s first button');
  }),

  // The row that links an account is lit rounded, inside the panel, as every row.
  'look-menu-add': checked('look-menu-add', CHAT, async (page) => {
    await page.locator('[data-account-chip]').waitFor();
    await pause(page, 300);
    await page.locator('[data-account-chip]').click();
    const menu = page.locator('[data-overlay="menu"]');
    await menu.waitFor();
    const add = menu.getByRole('menuitem', { name: 'Link an AI account' });
    await add.hover();
    await pause(page, 300);
    const look = await add.evaluate((el) => {
      const panel = el.closest('[data-overlay="menu"]').getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        lit: s.backgroundColor !== 'rgba(0, 0, 0, 0)',
        round: parseFloat(s.borderTopLeftRadius) > 0,
        inset: box.left - panel.left >= 4 && panel.right - box.right >= 4,
        line: parseFloat(s.borderTopWidth) === 0,
      };
    });
    same('the lit row that links an account', look, { lit: true, round: true, inset: true, line: true });
  }),

  // The row that adds (the + menu's New file), lit under the pointer, is rounded inside the line over
  // it.
  'look-pick-add': checked('look-pick-add', 'ref,open:done,plus:file', async (page) => {
    const add = page.locator('[data-measure="plus-menu"] [data-pick-add]').last();
    await add.waitFor({ timeout: 10_000 });
    await add.hover();
    await pause(page, 300);
    const look = await add.evaluate((el) => {
      const light = el.firstElementChild;
      const s = getComputedStyle(light);
      return { lit: s.backgroundColor !== 'rgba(0, 0, 0, 0)', round: parseFloat(s.borderTopLeftRadius) > 0 };
    });
    same('the lit row that adds a file', look, { lit: true, round: true });
  }),

  // The editor's completions (the words of a new file, which no language server serves): the list
  // stands inside its panel, its lit row rounded.
  'look-completion': checked(
    'look-completion',
    'ref,open:working,tabs:git=atlas+untitled=atlas',
    async (page) => {
      const content = page.locator('[data-file-tab] .cm-content').first();
      await content.waitFor({ timeout: 15_000 });
      await pause(page, 400);
      await content.click();
      await page.keyboard.type('session sessions sessionless\nses', { delay: 30 });
      const lit = page.locator('.cm-tooltip-autocomplete li[aria-selected]');
      await lit.waitFor({ timeout: 10_000 });
      await pause(page, 300);
      const look = await lit.evaluate((el) => {
        const panel = el.closest('.cm-tooltip-autocomplete').getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
          lit: s.backgroundColor !== 'rgba(0, 0, 0, 0)',
          round: parseFloat(s.borderTopLeftRadius) > 0,
          inset: box.left - panel.left >= 4 && panel.right - box.right >= 4 && box.top - panel.top >= 4,
        };
      });
      same('the lit completion', look, { lit: true, round: true, inset: true });
    },
  ),

  // A double click on a Git profile's name, at the head of its page, makes the name itself the field,
  // in its look and place, all of it selected, and nothing under it moves; a press beside it, in the
  // name's line, keeps the edit. (The author is edited in a dialog: no value of the page is a field.)
  'look-value-edit': checked('look-value-edit', 'ref,open:working,tabs:git=atlas,settings:gitProfiles', async (page) => {
    const head = '[data-settings-page] [data-detail-head]';
    const name = page.locator(`${head} h3 [data-cut-text]`);
    await name.waitFor({ timeout: 10_000 });
    await pause(page, 400);
    /**
     * How the text of `el` is drawn, where it starts (inside the field's plate under glass, which
     * stands out of the layout round it), and where the line under it stands.
     */
    const look = (el) => {
      const s = getComputedStyle(el);
      const under = el.closest('[data-detail-head]').querySelector('[data-cut-text]:not(h3 *, input)');
      return [
        `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`,
        s.letterSpacing,
        s.lineHeight,
        s.color,
        Math.round(el.getBoundingClientRect().left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth)),
        Math.round(under?.getBoundingClientRect().top ?? -1),
      ];
    };
    const before = await name.evaluate(look);
    await name.dblclick();
    const field = page.locator(`${head} [data-inline-input]`);
    await field.waitFor();
    await pause(page, 300);
    same('the name as a field: its look, its start and the line under it', await field.evaluate(look), before);
    // Without glass no box of its own; under glass a small field's plate round the text, 6 px beside it
    // and taken back by its margins (InlineInput).
    const box = await field.evaluate((el) => {
      const s = getComputedStyle(el);
      const glass = document.documentElement.hasAttribute('data-glass');
      return [glass || s.backgroundColor === 'rgba(0, 0, 0, 0)', s.borderTopWidth, s.outlineStyle, glass ? s.paddingLeft === '6px' && s.marginLeft === '-6px' : s.paddingLeft === '0px'];
    });
    same('the field’s box', box, [true, '0px', 'none', true]);
    const caret = await field.evaluate((el) => [el.selectionStart, el.selectionEnd, el.value.length]);
    same('what is selected', [caret[0], caret[1]], [0, caret[2]]);
    // Its line runs on past the name: a press there keeps the edit.
    const edge = await field.evaluate((el) => {
      const range = document.createElement('span');
      range.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:inherit';
      range.textContent = el.value;
      el.parentElement.append(range);
      const width = range.getBoundingClientRect().width;
      range.remove();
      const box = el.getBoundingClientRect();
      return { x: box.left + width, y: box.top + box.height / 2, right: el.parentElement.getBoundingClientRect().right };
    });
    if (edge.right - edge.x < 40) throw new Error('the name fills its line: no room beside it');
    await page.mouse.click(edge.x + 24, edge.y);
    await pause(page, 200);
    same(
      'the edit after a press beside the name',
      await field.evaluate((el) => document.activeElement === el),
      true,
    );
    await field.press('Escape');
  }),

  // F2 on the chat's tab makes its title the field itself, in its look, all of it selected (a double
  // click does not).
  'look-rename': checked('look-rename', CHAT, async (page) => {
    const title = page.locator('[data-header] [data-chat-title]').first();
    await title.waitFor();
    // The chat on screen: its tab's look, which the field keeps.
    await page.locator('[data-tab-head]').click();
    await pause(page, 300);
    /** How the text of `el` is drawn, and where the title's place is. */
    const look = (el) => {
      const s = getComputedStyle(el);
      const place = el.closest('[data-chat-title]').getBoundingClientRect();
      return {
        font: `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`,
        spacing: s.letterSpacing,
        lineHeight: s.lineHeight,
        color: s.color,
        place: [Math.round(place.left), Math.round(place.top), Math.round(place.height)],
      };
    };
    const before = await title.evaluate(look);
    await page.keyboard.press('F2');
    const field = title.locator('input');
    await field.waitFor();
    await pause(page, 200);
    same('the title as a field', await field.evaluate(look), before);
    // Under glass a small field's plate round the text, its padding taken back by its margins, so the
    // title stays where it stood (InlineInput); its ring is its focus, no outline.
    const box = await field.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.backgroundColor !== 'rgba(0, 0, 0, 0)', s.borderTopWidth, s.outlineStyle, s.paddingLeft, s.marginLeft];
    });
    same('the field’s box', box, [true, '0px', 'none', '6px', '-6px']);
    const caret = await field.evaluate((el) => [el.selectionStart, el.selectionEnd, el.value.length]);
    same('what is selected', [caret[0], caret[1]], [0, caret[2]]);
    // A press in the tab beside the title keeps the edit, the caret back at the end.
    await field.press('Home');
    const tab = await page.locator('[data-tab-head]').boundingBox();
    await page.mouse.click(tab.x + tab.width - 4, tab.y + tab.height / 2);
    await pause(page, 200);
    const kept = await field.evaluate((el) => [
      document.activeElement === el,
      el.selectionStart,
      el.value.length,
    ]);
    same('the field after a press beside it', [kept[0], kept[1]], [true, kept[2]]);
    await field.press('Escape');
  }),
};
