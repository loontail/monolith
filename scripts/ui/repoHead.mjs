// Scenes of where the repository and the branch stand, apart: in the Git tab the graph's head starts
// with the repository (its sign, its name, a chevron, a hairline after it), the toolbar's one control
// with a word, its menu of the project's repositories under it, names alone; the Changes head is
// "Changes", never cut, and the branch alone after it, its whole name as far as the head has room, the
// branch menu under it. Beside a chat, where no Git tab names it, the repository stands at the
// Changes head's end before ↗ and ⋯ (its sign and chevron alone in the narrowest column), the branch
// after "Changes" as in Git. Long names (`git-long-names`), the smallest window, and one repository,
// where there is nothing to pick. Each in Dusk and in Fog.

import { checked, keptReads, pause, same, watchKeptReads } from './lib.mjs';

const GIT = 'ref,open:working,tabs:git=atlas,column:changes,git-repos,git-long-names';
const CHAT = 'ref,open:done,tabs:git=atlas+chat,panel:changes,git-repos,git-long-names';

/** A checked scene, `name` in Dusk and `name-fog` in Fog, whose own pictures say `-fog` too. */
const both = (name, flags, run) => ({
  [name]: checked(name, flags, run),
  [`${name}-fog`]: checked(`${name}-fog`, `${flags},theme:light`, (page, tools) =>
    run(page, { ...tools, shot: (shot) => tools.shot(`${shot}-fog`) }),
  ),
});

const HEAD = 'aside[data-panel="changes"] [data-measure="panel-header"]';
const TOOLBAR = '[data-git-toolbar] [role="toolbar"]:visible';

const box = async (page, selector) => {
  const found = await page.locator(selector).first().boundingBox();
  if (!found) throw new Error(`${selector} is not on screen`);
  return found;
};
const away = async (page) => {
  await page.mouse.move(700, 880);
  await pause(page, 300);
};
async function gitOpened(page, tools, [w, h] = [1440, 900]) {
  await tools.resize(w, h);
  await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
  await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
  await pause(page, 600);
}
async function chatOpened(page, tools, [w, h] = [1440, 900]) {
  await tools.resize(w, h);
  await page.locator('aside[data-panel="changes"]').waitFor({ timeout: 10_000 });
  await page.locator(`${HEAD} [data-git-branch]`).waitFor({ timeout: 10_000 });
  await pause(page, 600);
}

/** The Changes head: its title whole or not, the branch's words, the repository's there, the actions. */
const headOf = (page) =>
  page.locator(HEAD).evaluate((head) => {
    const title = head.querySelector('[data-panel-title]');
    const branch = head.querySelector('[data-git-branch]');
    const repo = head.querySelector('[data-git-repository]');
    const name = repo?.querySelector('[data-git-repo-name]');
    return {
      title: title?.textContent.trim(),
      titleWhole: title ? title.scrollWidth <= title.clientWidth + 0.5 && title.getAttribute('data-cut') === null : null,
      branch: branch?.getAttribute('data-git-branch') ?? null,
      branchWords: branch?.querySelector('[data-git-branch-name]')?.textContent.replace(/\s+/gu, ' ').trim() ?? null,
      repo: repo?.getAttribute('data-git-repository') ?? null,
      repoNameShown: name ? getComputedStyle(name).display !== 'none' : null,
      actions: [...head.querySelectorAll('[data-panel-actions] button')].map((b) =>
        'gitPanelOpen' in b.dataset ? 'open' : 'gitPanelMore' in b.dataset ? 'more' : '?',
      ),
    };
  });
/** The graph's head, its parts left to right: the repository first, then hairlines and tools. */
const toolsOf = (page) =>
  page.locator(TOOLBAR).evaluate((bar) =>
    [...bar.querySelectorAll('[data-git-repository], [data-git-tool], [role="separator"]')].map((el) =>
      el.hasAttribute('data-git-repository')
        ? `repo:${el.querySelector('[data-git-repo-name]')?.textContent.trim()}`
        : el.getAttribute('role') === 'separator'
          ? '|'
          : el.dataset.gitTool,
    ),
  );
/** The graph's head's controls whose right edges pass its end, less its 6 px side. */
const past = (page) =>
  page.locator('[data-git-toolbar]:visible').evaluate((bar) => {
    const end = bar.getBoundingClientRect().right - 6;
    return [...bar.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().right - end > 0.5).length;
  });
/** Whether a cut text shows all of itself. */
const whole = (page, selector) =>
  page.locator(selector).first().evaluate((el) => !el.hasAttribute('data-cut') && el.scrollWidth <= el.clientWidth + 0.5);
/** The menu or popover's box under its trigger: 6 px down, its left edge 8 px left of the trigger's (or held inside the window). */
async function under(page, trigger, overlay) {
  const [t, o] = [await box(page, trigger), await box(page, overlay)];
  same('6 px under its trigger', Math.round(o.y - t.y - t.height), 6);
  const room = page.viewportSize().width - 8;
  same('at its trigger’s left, inside the window', Math.round(Math.min(t.x - 8, room - o.width) - o.x) <= 0 && o.x <= t.x + 1, true);
}
/** The repository menu's rows, each its words; checked first with ✓. */
const repoRows = (page) =>
  page
    .locator('[data-overlay="menu"] [role="menuitemradio"]')
    .evaluateAll((rows) =>
      rows.map((r) => `${r.getAttribute('aria-checked') === 'true' ? '✓ ' : ''}${r.textContent.replace(/\s+/gu, ' ').trim()}`),
    );
const ROWS = ['✓ atlas', 'web', 'hermes-infrastructure-archived', 'tenants-service-api', 'proto', 'infra Sign in to GitLab'];

/** The repository's tab, picked at the start of the graph's head. */
async function toTenants(page) {
  await page.locator(`${TOOLBAR} [data-git-repository="picker"]`).click();
  await page.getByRole('menuitemradio', { name: /^tenants-service-api/u }).click();
  await page.locator(`${HEAD} [data-git-branch-name]`, { hasText: '10313-sitemap-index-alerts' }).waitFor();
  await pause(page, 600);
}

export const scenes = {
  // The Git tab: the repository opens the graph's head, the branch is the Changes head's.
  ...both('rh-tab', GIT, async (page, tools) => {
    await gitOpened(page, tools);
    same('the graph’s head', (await toolsOf(page)).slice(0, 3), ['repo:atlas', '|', 'fetch']);
    same('the Changes head', await headOf(page), {
      title: 'Changes',
      titleWhole: true,
      branch: 'button',
      branchWords: 'main',
      repo: null,
      repoNameShown: null,
      actions: ['more'],
    });
    await toTenants(page);
    same('its tab', (await page.locator('[data-tab-docs] [role="tab"][aria-selected="true"]').innerText()).trim(), 'tenants-service-api');
    same('the repository at the head’s start', (await toolsOf(page))[0], 'repo:tenants-service-api');
    same('the branch whole at 392', await whole(page, `${HEAD} [data-git-branch-name]`), true);
    same('the title whole', (await headOf(page)).titleWhole, true);
    // The keys: the head's one Tab stop is the repository, → goes on to the tools.
    const stop = () =>
      page.locator(TOOLBAR).evaluate((bar) => {
        const on = [...bar.querySelectorAll('button')].filter((b) => b.tabIndex === 0);
        return on.map((b) => (b.hasAttribute('data-git-repository') ? 'repo' : b.dataset.gitTool));
      });
    same('one Tab stop, the repository', await stop(), ['repo']);
    await page.locator(`${TOOLBAR} [data-git-repository]`).focus();
    await page.keyboard.press('ArrowRight');
    same('→ to Fetch', await stop(), ['fetch']);
    await away(page);
    await tools.shot('rh-tab-1440');
  }),
  // The smallest window, Changes floating over the graph's side: the tools fold before the
  // repository's name gives way, nothing passes the head's end.
  ...both('rh-tab-narrow', GIT, async (page, tools) => {
    await gitOpened(page, tools);
    await toTenants(page);
    await tools.resize(900, 560);
    await pause(page, 600);
    if ((await page.locator('aside[data-panel="changes"]').count()) === 0) {
      await page.locator('[data-panel-button="changes"]').click();
      await pause(page, 600);
    }
    same('the repository first', (await toolsOf(page))[0], 'repo:tenants-service-api');
    same('nothing past the head’s end', await past(page), 0);
    same('the title whole', (await headOf(page)).titleWhole, true);
    await away(page);
    await tools.shot('rh-tab-900');
  }),
  // Several repositories' tabs, the one that showed kept behind the other: what is in it reads no
  // layout or style while it is kept (Chromium lays out what `content-visibility` skips for each
  // such read, and says so), whatever happens around it (another repository, the window resized, a
  // font loaded); once it shows, its cut texts are measured again for the room they have then.
  'rh-tab-kept': checked('rh-tab-kept', GIT, async (page, tools) => {
    await watchKeptReads(page);
    await gitOpened(page, tools);
    await keptReads(page);
    await toTenants(page);
    await page.locator(`${TOOLBAR} [data-git-repository="picker"]`).click();
    await page.getByRole('menuitemradio', { name: /^web/u }).first().click();
    await pause(page, 800);
    await tools.resize(1440, 760);
    await pause(page, 600);
    await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
    await pause(page, 600);
    await tools.resize(1100, 760);
    await pause(page, 600);
    const reads = await keptReads(page);
    if (reads.length > 0) throw new Error(`a kept view read its layout: ${reads.slice(0, 4).join('; ')}`);
    // Back to the first, narrower than it was: its cut texts stand in their room, whole or cut.
    await page.locator('[data-tab-docs] [role="tab"]').first().click();
    await page.locator('[data-center-view="git"]:not([data-kept]) [data-git-row]').first().waitFor();
    await pause(page, 800);
    const off = await page.evaluate(() =>
      [...document.querySelectorAll('[data-center-view="git"]:not([data-kept]) [data-cut-text]')]
        // A column of the graph folded away at this width clips its words: not its cut texts' room.
        .filter((el) => el.getBoundingClientRect().width > 20)
        .filter((el) => {
          if (el.dataset.cut === undefined) return el.scrollWidth > el.clientWidth + 0.5;
          const mark = el.querySelector('.mark')?.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return mark !== undefined && (mark.left < box.left - 0.5 || mark.right > box.right + 9);
        })
        .map((el) => el.textContent.trim().slice(0, 30)),
    );
    if (off.length > 0) throw new Error(`texts that run over once it shows: ${off.join(', ')}`);
  }),
  // Its menu under it: the project's repositories by their names, a second line only for a problem.
  ...both('rh-repos', GIT, async (page, tools) => {
    await gitOpened(page, tools);
    const trigger = `${TOOLBAR} [data-git-repository="picker"]`;
    await page.locator(trigger).click();
    await page.locator('[data-overlay="menu"] [role="menuitemradio"]').first().waitFor();
    await pause(page, 300);
    same('the rows', await repoRows(page), ROWS);
    same('its trigger open', await page.locator(trigger).getAttribute('aria-expanded'), 'true');
    await under(page, trigger, '[data-overlay="menu"]');
    await page.mouse.move(700, 600);
    await pause(page, 300);
    await tools.shot('rh-repos');
    // Esc closes it, the focus back on it.
    await page.keyboard.press('Escape');
    await pause(page, 300);
    same('closed', await page.locator('[data-overlay="menu"]').count(), 0);
  }),
  // The branch in the Changes head: the branch menu under it, by a click and by Alt+B.
  ...both('rh-branches', GIT, async (page, tools) => {
    await gitOpened(page, tools);
    const trigger = `${HEAD} [data-git-branch="button"]`;
    await page.locator(trigger).click();
    await page.locator('[data-git-branches]').waitFor();
    await pause(page, 400);
    same('its trigger open', await page.locator(trigger).getAttribute('aria-expanded'), 'true');
    await under(page, trigger, '[data-git-branches]');
    await page.mouse.move(700, 600);
    await tools.shot('rh-branches');
    await page.locator(trigger).click();
    await pause(page, 300);
    same('closed by its own click', await page.locator('[data-git-branches]').count(), 0);
    await page.locator('[data-git-rows]:visible').focus();
    await page.keyboard.press('Alt+KeyB');
    await page.locator('[data-git-branches]').waitFor();
    await pause(page, 300);
    await under(page, trigger, '[data-git-branches]');
  }),
  // Beside a chat: the branch after "Changes", the repository at the head's end before ↗ and ⋯.
  ...both('rh-panel', CHAT, async (page, tools) => {
    await chatOpened(page, tools);
    same('the head', await headOf(page), {
      title: 'Changes',
      titleWhole: true,
      branch: 'button',
      branchWords: 'main',
      repo: 'picker',
      repoNameShown: true,
      actions: ['open', 'more'],
    });
    const repo = `${HEAD} [data-git-repository="picker"]`;
    const [r, o] = [await box(page, repo), await box(page, `${HEAD} [data-git-panel-open]`)];
    same('the repository right before ↗', o.x - (r.x + r.width) < 12, true);
    await page.locator(repo).click();
    await page.locator('[data-overlay="menu"] [role="menuitemradio"]').first().waitFor();
    await pause(page, 300);
    same('the rows', await repoRows(page), ROWS);
    await under(page, repo, '[data-overlay="menu"]');
    await page.mouse.move(700, 600);
    await tools.shot('rh-panel-repos');
    await page.getByRole('menuitemradio', { name: /^tenants-service-api/u }).click();
    await page.locator(`${HEAD} [data-git-branch-name]`, { hasText: '10313-sitemap-index-alerts' }).waitFor();
    await pause(page, 600);
    same('still beside the chat', await page.locator('[data-git-tab]').isVisible(), false);
    same('the title whole', (await headOf(page)).titleWhole, true);
    await away(page);
    await tools.shot('rh-panel-1440');
    // Its own branch menu, under the branch.
    const branch = `${HEAD} [data-git-branch="button"]`;
    await page.locator(branch).click();
    await page.locator('[data-git-branches]').waitFor();
    await pause(page, 400);
    await under(page, branch, '[data-git-branches]');
    await page.mouse.move(700, 600);
    await tools.shot('rh-panel-branches');
    await page.keyboard.press('Escape');
    await pause(page, 300);
    same('closed', await page.locator('[data-git-branches]').count(), 0);
  }),
  // The narrowest column (340): the repository its sign and chevron alone, its name in its tooltip.
  ...both('rh-panel-narrow', CHAT, async (page, tools) => {
    await chatOpened(page, tools);
    const edge = page.getByRole('separator', { name: 'Width of the panel' }).first();
    await edge.focus();
    await page.keyboard.press('Home');
    await pause(page, 400);
    const width = Math.round((await box(page, 'aside[data-panel="changes"]')).width);
    same('the narrowest column', width, 340);
    await page.locator(`${HEAD} [data-git-repository="picker"]`).click();
    await page.getByRole('menuitemradio', { name: /^tenants-service-api/u }).click();
    await page.locator(`${HEAD} [data-git-branch-name]`, { hasText: '10313-sitemap-index-alerts' }).waitFor();
    await pause(page, 600);
    const head = await headOf(page);
    same('the title whole', head.titleWhole, true);
    same('the repository’s name hidden', head.repoNameShown, false);
    same('↗ and ⋯', head.actions, ['open', 'more']);
    await away(page);
    await tools.shot('rh-panel-340');
  }),
  // One repository beside a chat: its name, nothing to press; inside Git the graph's head has none.
  ...both('rh-one', 'ref,open:done,tabs:git=atlas+chat,panel:changes', async (page, tools) => {
    await chatOpened(page, tools);
    same('the repository’s words', (await headOf(page)).repo, 'plain');
    same('nothing to press', await page.locator(`${HEAD} [data-git-repository] button`).count(), 0);
    await away(page);
    await tools.shot('rh-one-panel');
    await page.locator('[data-tab-docs] [role="tab"]', { hasText: 'atlas' }).first().click();
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
    await pause(page, 600);
    same('no repository in the graph’s head', await page.locator('[data-git-toolbar] [data-git-repository]').count(), 0);
    same('none in the Changes head', (await headOf(page)).repo, null);
    await away(page);
    await tools.shot('rh-one-tab');
  }),
};
