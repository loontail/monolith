// Scenes of the focus's look: a click, or a focus a script gives (a dialog's first button, the
// button a view hands it to, a menu's row), draws no ring; the keys draw a quiet one in the focus
// colour, in the element's own corners; a scroll region never has one; a focused field's border is
// one step over its edge; a lit row of a menu or pick list is rounded inside the panel; a name
// renamed in place looks as its text did. Each fails the run when it does not hold.

import { checked, chatBox, openPanel, pause, same } from './lib.mjs';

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
  }),

  // A line of work clicked open shows no ring.
  'look-work-click': checked('look-work-click', CHAT, async (page) => {
    const line = page.locator('[role="log"][aria-label="Conversation"] button[data-work]').first();
    await line.waitFor();
    await line.click();
    await pause(page, 300);
    await noRing(page, 'a line of work after a click');
  }),

  // The composer's border with the focus is the focus colour, not the text colour.
  'look-composer': checked('look-composer', CHAT, async (page) => {
    await chatBox(page).click();
    await pause(page, 200);
    const border = await page.locator('[data-composer]').evaluate((el) => getComputedStyle(el).borderTopColor);
    same('the composer’s border with the focus', border, await token(page, 'focus', '[data-composer]'));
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

  // The row that adds a project, lit under the pointer, is rounded inside the line over it.
  'look-pick-add': checked('look-pick-add', 'ref,open:working,tabs:git=atlas+new=atlas', async (page) => {
    const chip = page.getByRole('button', { name: /^Project:/ });
    await chip.waitFor();
    await chip.click();
    const add = page.locator('[data-overlay="popover"] [data-pick-add]').last();
    await add.waitFor();
    await add.hover();
    await pause(page, 300);
    const look = await add.evaluate((el) => {
      const light = el.firstElementChild;
      const s = getComputedStyle(light);
      return { lit: s.backgroundColor !== 'rgba(0, 0, 0, 0)', round: parseFloat(s.borderTopLeftRadius) > 0 };
    });
    same('the lit row that adds a project', look, { lit: true, round: true });
  }),

  // A double click makes the title the field itself, in its look, the caret at the end.
  'look-rename': checked('look-rename', CHAT, async (page) => {
    const title = page.locator('[data-header] [data-chat-title]').first();
    await title.waitFor();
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
    await title.dblclick();
    const field = title.locator('input');
    await field.waitFor();
    await pause(page, 200);
    same('the title as a field', await field.evaluate(look), before);
    const box = await field.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.backgroundColor, s.borderTopWidth, s.outlineStyle, s.paddingLeft];
    });
    same('the field’s box', box, ['rgba(0, 0, 0, 0)', '0px', 'none', '0px']);
    const caret = await field.evaluate((el) => [el.selectionStart, el.selectionEnd, el.value.length]);
    same('the caret', [caret[0], caret[1]], [caret[2], caret[2]]);
    same('what is selected', await page.evaluate(() => String(getSelection())), '');
  }),
};
