// Scenes of the composer, its menus and lists, the dock, and New chat:
// the reference's New chat and the composer of its chats, each picker
// and its states, the `/` and `@` lists with and without matches, files, the queue, the checklist,
// the context figure, Stop and "Stop now", the notices and the bars, narrow places.

import {
  attachImage,
  chatBox,
  checked,
  homeBox,
  mock,
  openModeMenu,
  pause,
  pickChip,
  ref,
  same,
  startFromHome,
  typeInComposer,
} from './lib.mjs';
import { checkComposer } from './sizes.mjs';

// ---- The reference ----

const SEND = { send: { w: 32, h: 32, radius: 8 } };
/**
 * New chat: a chat's box of 700 x 90 where a chat has it, with its chips as drawn (a hidden chat's
 * composer is on the page too), each chip a pixel wider than drawn for its icon of 16 px (the icons'
 * even sizes); the project's and the branch's plates in the header.
 */
const IN_NEW = '[data-new-chat]';
const NEW = {
  'the New chat box': { at: `${IN_NEW} [data-measure="composer"]`, w: 700, h: 90, radius: 8 },
  'the New chat Send': { at: `${IN_NEW} [data-send]`, w: 32, h: 32, radius: 8 },
  'project-plate': { h: 26, text: true },
  'start-plate': { h: 26, text: true },
  'the model chip': { at: `${IN_NEW} [data-chip="model"]`, w: 109.5, h: 30, text: true },
  'the mode chip': { at: `${IN_NEW} [data-chip="mode"]`, w: 105.7, h: 30, text: true },
  'the effort chip': { at: `${IN_NEW} [data-chip="effort"]`, w: 103.6, h: 30, text: true },
};
/** A chat's box of 700 x 90; Stop beside Send while a turn runs. */
const CHAT = { ...SEND, composer: { w: 700, h: 90, radius: 8 } };
const WORKING = { ...CHAT, stop: { w: 32, h: 32, radius: 8 } };

const NEW_CHAT = 'ref,open:working,tabs:git=atlas+new=atlas';
/** A first message whose first line is longer than a title (cut at 80 characters). */
const FIRST_MESSAGE =
  'here I will write feedback about the app and in this same session you will fix everything I find, one item after another';
const FIRST_LINE = `${FIRST_MESSAGE.slice(0, 80)}…`;
const done = (flags = '') => `ref,open:done${flags ? `,${flags}` : ''}`;
const working = (flags = '') => `ref,open:working${flags ? `,${flags}` : ''}`;

/** Opens a chip's menu by the start of its name ("Model", "Permission mode", "Effort", "Project"). */
const openChip = async (page, name) => {
  await page.getByRole('button', { name: new RegExp(`^${name}:`) }).click();
  await pause(page, 400);
};

export const scenes = {
  ...ref('new', { sizes: NEW }),
  ...ref('work', { sizes: WORKING }),
  ...ref('limit', { sizes: CHAT }),

  // The pickers: upwards in a chat, downwards in New chat.
  'composer-model-menu': mock(done(), (page) => openChip(page, 'Model')),
  'composer-mode-menu': mock(done(), (page) => openChip(page, 'Permission mode')),
  'composer-effort-menu': mock(done(), (page) => openChip(page, 'Effort')),
  'composer-model-loading': mock('demo,no-catalog,open:m1', (page) => openChip(page, 'Model')),
  'composer-mode-policy': mock('policy,open:m1', (page) => openChip(page, 'Permission mode')),
  'composer-pick-pending': mock('demo,slow-options,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Permission mode', /^Plan/);
    await pause(page, 500);
  }),
  'composer-pick-refused': mock('demo,action-error,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', /^Haiku/);
    await pause(page, 700);
  }),
  'composer-pick-later': mock('demo,open:m3', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', /^Sonnet/);
    await page.locator('[data-chip="model"]').hover();
    await pause(page, 900);
  }),
  'composer-credits': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', /^Fable/);
    await pause(page, 500);
  }),
  'new-project-menu': mock(NEW_CHAT, (page) => openChip(page, 'Project')),
  'new-start-menu': mock(NEW_CHAT, (page) => openChip(page, 'Starts in')),
  'new-model-menu': mock(NEW_CHAT, (page) => openChip(page, 'Model')),
  'new-mode-menu': mock(NEW_CHAT, (page) => openChip(page, 'Permission mode')),
  'new-effort-menu': mock(NEW_CHAT, (page) => openChip(page, 'Effort')),
  'new-account-menu': mock(NEW_CHAT, async (page) => {
    await page.locator('[data-draft-account]').click();
    await pause(page, 400);
  }),

  // Bypass: only in a chat, behind its dialog.
  'composer-bypass-dialog': mock('demo,open:m1', async (page) => {
    await openModeMenu(page);
    await page.getByRole('menuitemradio', { name: /^Bypass/ }).click();
    await pause(page, 600);
  }),
  'composer-bypass-policy': mock('worktree,policy,open:mw1', (page) => openModeMenu(page)),
  'composer-bypass-on': mock('worktree,bypass,open:mw1', (page) => pause(page, 900)),

  // The `/` and `@` lists: matches, none, Esc closes and nothing stops.
  'composer-slash': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  }),
  'composer-slash-match': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/tri');
    await pause(page, 400);
  }),
  'composer-slash-none': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/zzzz');
    await pause(page, 400);
  }),
  'composer-slash-esc': mock(working(), async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/zzzz');
    await pause(page, 300);
    await page.keyboard.press('Escape');
    await pause(page, 400);
    if ((await page.locator('[data-slash-list]').count()) > 0) throw new Error('Esc left the list open');
    if ((await page.locator('[data-stop]').count()) === 0) throw new Error('Esc stopped the turn');
  }),
  'composer-mention': mock(done(), async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('Look at @src');
    await pause(page, 900);
  }),
  // With a worktree picked, `@` lists the folder its chat will run in.
  'new-worktree-mention': mock('worktree', async (page) => {
    await openChip(page, 'Project');
    await page.getByRole('option', { name: /cedar-3f2/u }).click();
    await pause(page, 400);
    await homeBox(page).click();
    await page.keyboard.type('Look at @');
    await pause(page, 900);
    if ((await page.locator('[data-mention-list] [role="option"]').count()) === 0)
      throw new Error('the @ list of the worktree is empty');
  }),
  'new-slash': mock(NEW_CHAT, async (page) => {
    await pause(page, 700);
    await homeBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  }),

  // Files: a picture and a refused file.
  'composer-files': mock(done(), async (page) => {
    await pause(page, 600);
    await attachImage(page);
    await chatBox(page).click();
    await page.keyboard.type('What is wrong with this frame?');
    await pause(page, 300);
  }),
  'composer-file-refused': mock(done(), async (page) => {
    await pause(page, 600);
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: 'photo.bmp',
        mimeType: 'image/bmp',
        buffer: Buffer.from('BM'),
      });
    await pause(page, 500);
  }),
  'new-files-only': mock(NEW_CHAT, async (page) => {
    await pause(page, 600);
    await attachImage(page);
    await pause(page, 300);
  }),

  // The dock: the queue, Edit, the checklist, the context figure.
  'dock-queue': mock(working('chat-queue'), (page) => pause(page, 900)),
  'dock-queue-edit': mock(working('chat-queue'), async (page) => {
    await pause(page, 900);
    await chatBox(page).click();
    await page.keyboard.type('and keep the tests green');
    await page.locator('[data-queue-edit]').first().click();
    await pause(page, 900);
  }),
  'dock-todos': mock(working('chat-todos'), (page) => pause(page, 900)),
  'dock-todos-open': mock(working('chat-todos'), async (page) => {
    await pause(page, 900);
    await page.locator('[data-todo-line] [aria-expanded]').click();
    await pause(page, 400);
  }),
  'dock-context-low': mock(working('chat-context-low'), (page) => pause(page, 900)),
  'dock-goal': mock('demo,goal,open:m1', (page) => pause(page, 900)),

  // Stop and Send together; Stop that nothing ends becomes "Stop now".
  'composer-queues': mock(working(), async (page) => {
    await pause(page, 700);
    await typeInComposer(page, 'Also check the bridge.');
    await pause(page, 600);
  }),
  'composer-stop-now': mock(working('stop-hangs'), async (page) => {
    await pause(page, 700);
    await page.locator('[data-stop]').click();
    await pause(page, 8600);
    await page.locator('[data-stop]').hover();
    await pause(page, 600);
  }),
  // Stop goes with the turn it stopped, clicked or pressed with Enter: the keys go to the box, never
  // to the page. The webview fires a blur on a control it takes away.
  ...Object.fromEntries(
    [
      ['composer-stop-focus', (stop) => stop.click()],
      ['composer-stop-focus-key', (stop) => stop.focus().then(() => stop.press('Enter'))],
    ].map(([name, press]) => [
      name,
      mock('demo,open:m1', async (page) => {
        await pause(page, 900);
        await typeInComposer(page, 'Tell me a long story');
        const stop = page.locator('[data-stop]');
        await stop.waitFor();
        await pause(page, 300);
        await press(stop);
        await stop.waitFor({ state: 'detached', timeout: 20_000 });
        await pause(page, 300);
        const at = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? 'the page');
        same('the focus after Stop', at, 'Message');
      }),
    ]),
  ),

  // Bars in the composer's place.
  'dock-archived': mock('demo,archived,open:m3', (page) => pause(page, 900)),
  'dock-worktree-removed': mock('worktree,worktree-removed,open:mw1', (page) => pause(page, 900)),
  'dock-cannot-continue': mock('ref,chat-failed:start,open:limit', (page) => pause(page, 900)),

  // A new chat is named by its first line at once, then by the title the CLI made of it; the
  // header, the tab and the sidebar follow.
  ...Object.fromEntries(
    [
      ['new-named-first-line', 700, FIRST_LINE],
      ['new-named-generated', 2600, 'Here I will write feedback'],
    ].map(([name, wait, title]) => [
      name,
      checked(name, NEW_CHAT, async (page) => {
        await startFromHome(page, FIRST_MESSAGE, wait);
        same('the header', (await page.locator('[data-chat-title]').first().textContent())?.trim(), title);
      }),
    ]),
  ),
  // New chat: a refused start keeps text and files; a signed-out account signs in in Send's place.
  'new-refused': mock(`${NEW_CHAT},refusal-busy`, (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'new-signed-out': mock(`${NEW_CHAT},acc-signedout`, (page) => pause(page, 900)),
  // The project's folder is missing: Locate picks it (the mock's picker answers at once), or says why not.
  'new-missing': mock(`${NEW_CHAT},proj-missing`, (page) => pause(page, 900)),
  'new-missing-located': mock(`${NEW_CHAT},proj-missing`, async (page) => {
    await page.getByRole('button', { name: 'Locate', exact: true }).click();
    await pause(page, 900);
  }),
  'new-missing-refused': mock(`${NEW_CHAT},proj-missing,proj-refused`, async (page) => {
    await page.getByRole('button', { name: 'Locate', exact: true }).click();
    await pause(page, 900);
  }),
  // The project's Files beside New chat from the start (its header has the project's two panel
  // buttons): a file opens in a tab before anything is written, and no chat starts.
  'new-files': checked('new-files', NEW_CHAT, async (page) => {
    await page.locator('[data-files-panel] [data-file-row="README.md"]').waitFor();
    same(
      'the panel buttons',
      await page
        .locator('[data-panel] [data-panel-button]')
        .evaluateAll((all) => all.map((b) => b.dataset.panelButton)),
      ['changes', 'files'],
    );
    const chats = await page.locator('[data-side-row^="chat:"]').count();
    await page.locator('[data-files-panel] [data-file-row="README.md"]').click();
    await pause(page, 900);
    same('the tabs', await page.locator('[data-tab-strip] [role="tab"]').count(), 2);
    same('the chats', await page.locator('[data-side-row^="chat:"]').count(), chats);
  }),
  // A chat had Agents open: New chat has its own panel, Files, which stays as a file opens from it;
  // the chat has Agents again.
  'new-files-after-agents': checked('new-files-after-agents', working('panel:agents'), async (page) => {
    const shown = () => page.locator('[data-panel]').getAttribute('data-panel');
    const buttons = () =>
      page
        .locator('[data-panel] [data-panel-button]')
        .evaluateAll((all) => all.map((b) => b.dataset.panelButton));
    await page.locator('[data-panel="agents"]').waitFor();
    await page.keyboard.press('Control+KeyN');
    await page.locator('[data-files-panel] [data-file-row="README.md"]').waitFor();
    same('beside New chat', await shown(), 'files');
    await page.locator('[data-files-panel] [data-file-row="README.md"]').click();
    await pause(page, 900);
    same('the tabs', await page.locator('[data-tab-strip] [role="tab"]').count(), 2);
    same('beside its file', [await shown(), await buttons()], ['files', ['changes', 'files']]);
    await page.locator('[data-side-row="chat:working"]').click();
    await pause(page, 700);
    same('beside the chat', await shown(), 'agents');
  }),
  // A common window with Files beside: the plates keep their names, the account gives way to its mark
  // first; wider, its words come back.
  'new-1120': checked('new-1120', NEW_CHAT, async (page, { resize, shot }) => {
    await resize(1120, 760);
    await page.locator('[data-files-panel]').waitFor();
    await pause(page, 900);
    const names = () =>
      page
        .locator('[data-new-chat] :is([data-chip="project"], [data-chip="start"]) .truncate')
        .evaluateAll((all) =>
          all.map((el) => (el.scrollWidth <= el.clientWidth + 1 ? el.textContent?.trim() : 'cut')),
        );
    const words = () => page.locator('[data-new-chat] [data-account-words]').count();
    same('the plates', await names(), ['atlas', 'main']);
    same('the account', await words(), 0);
    await shot('new-1120-mark');
    await resize(1440, 900);
    await pause(page, 600);
    same('wide, the plates', await names(), ['atlas', 'main']);
    same('wide, the account', await words(), 1);
  }),
  // The least room Files leaves the header (the panel at its widest beside the narrowest window that
  // has it beside): each plate keeps the first characters of its name, and nothing goes past the
  // header's end.
  'new-tight': checked('new-tight', NEW_CHAT, async (page, { resize }) => {
    await resize(1100, 700);
    await page.locator('[data-files-panel]').waitFor();
    await pause(page, 600);
    const edge = await page.locator('[data-panel] [role="separator"]').boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x - 300, edge.y + edge.height / 2, { steps: 6 });
    await page.mouse.up();
    await pause(page, 600);
    const kept = await page
      .locator('[data-new-chat] :is([data-chip="project"], [data-chip="start"]) .truncate')
      .evaluateAll((all) => all.map((el) => el.clientWidth >= Math.min(el.scrollWidth, 30)));
    same('the plates keep their first characters', kept, kept.map(() => true));
    same(
      'within the header',
      await page
        .locator('[data-new-chat] [data-header]')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
  }),
  // The smallest window: Files would float over the field, so only its buttons show; opened, it
  // floats, and a click into the field puts it away without closing it for a wide window.
  'new-narrow': checked('new-narrow', 'ref,open:working,narrow,tabs:new=atlas', async (page, { resize, shot }) => {
    await homeBox(page).waitFor();
    await pause(page, 900);
    await shot('new-narrow-start');
    same('the panel', await page.locator('[data-panel]').count(), 0);
    same(
      'its buttons',
      await page
        .locator('[data-new-chat] [data-panel-button]')
        .evaluateAll((all) => all.map((b) => b.dataset.panelButton)),
      ['changes', 'files'],
    );
    const send = await page.locator('[data-new-chat] [data-send]').boundingBox();
    same(
      'Send is not covered',
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('[data-send]') != null,
        [send.x + send.width / 2, send.y + send.height / 2],
      ),
      true,
    );
    await page.locator('[data-new-chat] [data-panel-button="files"]').click();
    await page.locator('[data-panel="files"][data-panel-floating]').waitFor();
    await shot('new-narrow-opened');
    // At its left end: the panel floats over the rest of it.
    await homeBox(page).click({ position: { x: 24, y: 8 } });
    await pause(page, 400);
    same('put away', await page.locator('[data-panel]').count(), 0);
    await resize(1440, 900);
    await page.locator('[data-panel="files"]:not([data-panel-floating])').waitFor();
  }),
  // Files beside New chat stays beside the chat Send starts: nothing on screen changes.
  'new-send-keeps-files': checked(
    'new-send-keeps-files',
    working('panel:agents,tabs:new=atlas'),
    async (page) => {
      await page.locator('[data-panel="files"]').waitFor();
      await startFromHome(page, 'Map the session runtime', 1500);
      await page.locator('[data-new-chat]').waitFor({ state: 'hidden' });
      same('beside the chat', await page.locator('[data-panel]').getAttribute('data-panel'), 'files');
    },
  ),
  // Where it starts with a worktree: each says where its folder is, New worktree closes the list.
  'new-start-worktrees': mock('worktree', (page) => openChip(page, 'Starts in')),
  // A worktree picked from the branch's plate: the plate says its branch, Files shows its folder.
  'new-worktree-start': checked('new-worktree-start', 'worktree,panel:files', async (page) => {
    await openChip(page, 'Starts in');
    await page.getByRole('option', { name: /cedar-3f2/u }).click();
    await pause(page, 900);
    same(
      'the branch plate',
      await page.locator('[data-chip="start"]').getAttribute('aria-label'),
      'Starts in: cedar-3f2',
    );
  }),
  // New worktree from the project menu is Git's dialog; Create picks the new worktree for the draft.
  'new-worktree': mock('worktree', async (page) => {
    await openChip(page, 'Project');
    await page.getByRole('option', { name: 'New worktree' }).click();
    await pause(page, 900);
  }),
  'new-worktree-picked': mock('worktree', async (page) => {
    await openChip(page, 'Project');
    await page.getByRole('option', { name: 'New worktree' }).click();
    await pause(page, 900);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await pause(page, 1200);
  }),

  // Narrow: the chips give way to their icons; Send and Stop stay.
  'composer-narrow': mock(working('narrow,panel:agents'), (page) => pause(page, 900)),
  'composer-split': mock('ref,open:done,tabs:git=atlas+browser=localhost:5173,split', (page) =>
    pause(page, 1200),
  ),
  // The context figure left of Send, always there once a turn told it: its bar and "42k / 200k";
  // its tooltip has the figures and the chat's tokens.
  'composer-context': mock(done(), async (page) => {
    await pause(page, 900);
    const meter = page.locator('[data-context-meter]');
    same('the context figure', (await meter.textContent())?.trim(), '42k / 200k');
    await meter.hover();
    await pause(page, 1200);
  }),
  // A turn runs and the context runs low beside a page: the figure is the share used only,
  // the chips their icons; Stop and Send stay in the box, at 374 px and in a 360 px column (a
  // composer of 328).
  ...Object.fromEntries(
    [
      ['composer-split-context', null],
      ['composer-360-context', [1100, 700]],
    ].map(([name, size]) => [
      name,
      checked(
        name,
        working('chat-context-low,tabs:git=atlas+browser=localhost:5173,split'),
        async (page, tools) => {
          if (size) await tools.resize(...size);
          await pause(page, 1200);
          same('what leaves the composer', await checkComposer(page), []);
          same(
            'the context figure',
            (await page.locator('[data-context-meter="low"]').textContent())?.trim(),
            '88%',
          );
        },
      ),
    ]),
  ),
};
