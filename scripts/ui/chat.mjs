// Scenes of the chat: the transcript as turns, each a line of its work over its answer (folded,
// opened with its thoughts and steps on their line, a step opened in place and shown whole, at work,
// with a step that failed), the lines a turn ends with, the dock's queue, a long turn
// and its frames, a view that keeps what is read in place; and the chat's menu, forks and states.

import {
  checked,
  findInChat,
  framesP95,
  framesWhile,
  longestFrame,
  measureWords,
  mock,
  chatMenuItem,
  openChatMenu,
  openStep,
  openWork,
  pause,
  ref,
  renameChat,
  same,
  scriptTime,
  scrollChat,
  showWhole,
  step,
  tasksOf,
} from './lib.mjs';

/** How far the scroll box of `locator` (itself or the nearest one around it) is scrolled, px. */
const scrolledBy = (locator) =>
  locator.evaluate((el) => {
    let box = el;
    while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
    return box?.scrollTop ?? 0;
  });

/** How fast the scroll scenes turn the wheel: a notch a frame, and a fling. */
const SPEEDS = [
  ['a notch a frame (100 px)', 100, 120],
  ['a fling (900 px a frame)', 900, 30],
];

/** The frames while the wheel scrolls `scroller` by `by` px `steps` times; it must move. */
async function wheelScroll(page, scroller, by, steps) {
  const box = await scroller.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const from = await scrolledBy(scroller);
  const frames = await framesWhile(page, async () => {
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, by);
      await page.waitForTimeout(16);
    }
  });
  if ((await scrolledBy(scroller)) === from) throw new Error('the wheel did not scroll the conversation');
  await pause(page, 300);
  return frames;
}
/** What the line under the thought that streams says, and its estimate ("≈1.2k tokens" is 1200). */
const thoughtCount = (page) =>
  page.locator(`${LOG} [data-thought="live"] [data-message-meta]`).last().evaluate((el) => {
    const line = (el.textContent ?? '').replace(/\s+/gu, ' ').trim();
    const n = /≈([\d,.]+)(k?) tokens/u.exec(line);
    return { line, tokens: n ? Number(n[1].replaceAll(',', '')) * (n[2] ? 1000 : 1) : 0 };
  });
/** Opens the line of the turn that runs, once it is there: its work is folded until opened. */
const openLive = async (page) => {
  const line = page.locator(`${LOG} [data-work="live"] [data-work-line]`).last();
  await line.waitFor({ timeout: 15_000 });
  if ((await line.getAttribute('aria-expanded')) === 'false') await line.click();
  await pause(page, 300);
};
const said = ({ p95, max, frames }) => `rAF p95 ${p95.toFixed(1)} ms, longest ${max.toFixed(1)} ms (${frames} frames)`;

/** What an element says, its parts apart by one space. */
const words = (locator) => locator.evaluate((el) => el.innerText.replace(/\s+/gu, ' ').trim());

/**
 * How each step of the opened work shows what shows only under the pointer and the keys: its
 * figures, its chevron, an agent's Open; [data-step, '1' or '0' for each] per step: '1' where it is
 * seen, '0' where it is clipped away (it or what holds it in the row; never only made clear).
 */
const quietParts = (page) =>
  page.locator(`${LOG} [data-step]`).evaluateAll((steps) =>
    steps.map((s) => {
      const row = s.querySelector('[data-step-row]');
      const parts = [
        row.querySelector('[data-step-facts]'),
        row.querySelector('[data-step-agent]'),
        row.querySelector('[data-step-chevron]'),
      ].filter(Boolean);
      const shown = (el) => {
        for (let at = el; at && at !== row; at = at.parentElement) {
          const style = getComputedStyle(at);
          if (style.opacity === '0') return 'clear';
          if (style.clipPath !== 'none') return '0';
        }
        return '1';
      };
      return [s.getAttribute('data-step'), parts.map(shown)];
    }),
  );

/** A scene in Black and in Fog (`-light`). */
const both = (name, flags, run) => ({
  [name]: mock(flags, run),
  [`${name}-light`]: mock(`${flags},theme:light`, run),
});

/**
 * Throws unless the line of the opened work runs unbroken from the first sign to the last: each
 * row's part of it ends where the next row's begins, through the signs' middle.
 */
const lineRuns = (page) =>
  page.evaluate((log) => {
    const rows = [...document.querySelectorAll(`${log} [data-on-line]`)];
    if (rows.length < 2) throw new Error(`${rows.length} rows on the line`);
    const signs = rows.map((r) => r.querySelector('[data-step-sign]').getBoundingClientRect());
    const parts = rows.flatMap((r) => [...r.querySelectorAll(':scope > [data-line]')].map((l) => l.getBoundingClientRect()));
    const middle = signs[0].left + signs[0].width / 2;
    for (const p of parts)
      if (Math.abs(p.left + p.width / 2 - middle) > 1) throw new Error(`a part of the line stands at ${p.left}, the signs at ${middle}`);
    // Between two signs the line leaves no gap but the 3 px around each sign.
    for (let i = 1; i < signs.length; i++) {
      const from = signs[i - 1].bottom + 3;
      const to = signs[i].top - 3;
      const covered = parts
        .filter((p) => p.bottom > from - 0.5 && p.top < to + 0.5)
        .reduce((n, p) => n + Math.min(p.bottom, to) - Math.max(p.top, from), 0);
      if (to - from - covered > 1.5) throw new Error(`the line breaks between sign ${i} and ${i + 1}`);
    }
  }, LOG);

// ---- The reference ----

const LOG = '[role="log"][aria-label="Conversation"]';
/** The transcript as drawn: a 700 px column, the first message, the lines; the foot of a turn. */
const TRANSCRIPT = {
  'the column': { at: `${LOG} [data-key] > div`, w: 700 },
  // One line of 20 with 10 over and under it.
  'the first message': {
    at: `${LOG} [data-key]:first-child [data-measure="bubble"]`,
    w: 302,
    h: 40,
    text: true,
  },
  bubble: { h: 40, radius: 14 },
};
/** A turn's end stands under its last message now: the reference's screens measure no foot of their own. */
const FOOT = TRANSCRIPT;
const LIMIT = { ...FOOT, 'turn-notice': { w: 700, h: 44, radius: 8 } };
const MOVED = { ...FOOT, 'chat-divider': { h: 19 } };

/**
 * Throws when what is read moved while `run` went on: the first of the rows in view (the one at the
 * view's top, also when it began above it) that is still there must stand where it stood. A row may
 * go meanwhile (the foot of an answer that is no longer the last loses its Copy).
 */
const expectStill = async (page, run) => {
  const inView = () =>
    page.evaluate((log) => {
      const list = document.querySelector(log);
      if (!list) return [];
      const { top, bottom } = list.getBoundingClientRect();
      return [...list.querySelectorAll('[data-key]')]
        .map((r) => ({ key: r.dataset.key, box: r.getBoundingClientRect() }))
        .filter((r) => r.box.bottom > top && r.box.top < bottom)
        .map((r) => ({ key: r.key, top: r.box.top }))
        .sort((a, b) => a.top - b.top);
    }, LOG);
  const before = await inView();
  if (before.length === 0) throw new Error('no row in view');
  await run();
  const after = await page.evaluate(
    ([log, keys]) =>
      keys.map(
        (key) =>
          document.querySelector(`${log} [data-key="${CSS.escape(key)}"]`)?.getBoundingClientRect().top ??
          null,
      ),
    [LOG, before.map((r) => r.key)],
  );
  const kept = before.findIndex((_, i) => after[i] !== null);
  if (kept < 0) throw new Error(`no row of ${before.map((r) => r.key).join(', ')} is left`);
  const was = before[kept];
  if (Math.abs(after[kept] - was.top) > 1)
    throw new Error(`the row ${was.key} moved from ${was.top} to ${after[kept]}`);
};

/** Every cause a failed turn can have, each a scene (`chat-failed:<cause>`). */
const CAUSES = [
  'auth',
  'overloaded',
  'contextFull',
  'modelNotFound',
  'network',
  'maxTurns',
  'budget',
  'start',
  'exit',
  'other',
];

export const scenes = {
  ...ref('work', { sizes: TRANSCRIPT }),
  ...ref('one', { sizes: TRANSCRIPT }),
  ...ref('limit', { sizes: LIMIT }),
  ...ref('moved', { flags: 'moved', sizes: TRANSCRIPT }),
  ...ref('changes', { sizes: TRANSCRIPT }),

  // A step opened in place and shown whole: an edit's change, a command's output.
  'chat-work-open': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await openWork(page);
    await showWhole(page, 'edit', 'session.rs');
    await pause(page, 400);
  }),
  'chat-work-command': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await openWork(page);
    await showWhole(page, 'bash');
    await pause(page, 400);
    await scrollChat(page, 1);
  }),
  // A turn's work as one line over its answer, "Worked 1m 34s · 6k tokens", every turn of the
  // chat folded.
  ...both('chat-worklog', 'ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    const line = page.locator(`${LOG} [data-work-line]`).last();
    same('the last turn’s line', await words(line), 'Worked 1m 34s · 6k tokens');
    same('the last turn’s line is folded', await line.getAttribute('aria-expanded'), 'false');
  }),
  // Opened, the turn's work in order on its line: thoughts in words, two reads, the agent, the edit
  // with its change opened in place, the test run with the end of its output; the line from the
  // first sign to the last. At rest every step shows its sign, verb and target only: its figures, an
  // agent's Open, the chevrons and the thoughts' times wait for the pointer; no step says it went well.
  ...both('chat-worklog-open', 'ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line]`).last().click();
    await pause(page, 300);
    await openStep(page, 'edit', 'session.rs');
    await openStep(page, 'bash', 'cargo test');
    const steps = await page
      .locator(`${LOG} [data-step]`)
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-step')));
    same('the steps on the line', steps, ['read', 'read', 'agent', 'edit', 'bash']);
    same('the thoughts on the line', await page.locator(`${LOG} [data-thought]`).count(), 3);
    await lineRuns(page);
    await page.locator(`${LOG} [data-work-line]`).last().evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.mouse.move(0, 0);
    await pause(page, 400);
    for (const [kind, shown] of await quietParts(page))
      if (shown.some((o) => o !== '0')) throw new Error(`the ${kind} step shows its figures at rest (${shown})`);
    // A thought's time and Copy take no line at rest, no empty band under its text: they stand over
    // its last line, at its end, clipped away until the pointer or the keys come to it.
    const times = await page.locator(`${LOG} [data-thought] [data-message-meta]`).evaluateAll((els) =>
      els.map((el) => {
        for (let at = el; at && !at.matches('[data-thought]'); at = at.parentElement)
          if (getComputedStyle(at).clipPath !== 'none') return '0';
        return '1';
      }),
    );
    if (times.some((o) => o !== '0')) throw new Error(`a thought shows its time at rest (${times})`);
    /** Each done thought's foot: how it stands, and how far its column reaches under its text, px. */
    const feet = () =>
      page.locator(`${LOG} [data-thought="done"] [data-message-foot]`).evaluateAll((els) =>
        els.map((el) => {
          const text = el.closest('[data-thought]').querySelector('[data-thought-text]');
          const [t, c, f] = [text, text.parentElement, el].map((e) => e.getBoundingClientRect());
          return {
            position: getComputedStyle(el).position,
            band: Math.round(c.bottom - t.bottom),
            right: Math.round(c.right - f.right),
            bottom: Math.round(t.bottom - f.bottom),
          };
        }),
      );
    const bands = await feet();
    if (bands.some((b) => b.position !== 'absolute' || b.band !== 0))
      throw new Error(`a thought keeps a line under it at rest (${JSON.stringify(bands)})`);
    // Under the pointer they show over its last line, at its end, and the words there fade out.
    const thought = page.locator(`${LOG} [data-thought="done"]`).first();
    const box = await thought.locator('[data-thought-text]').boundingBox();
    if (!box || box.y < 0 || box.y + 12 > (page.viewportSize()?.height ?? 0))
      throw new Error('the first thought is not in view');
    await page.mouse.move(box.x + 8, box.y + 6);
    await pause(page, 300);
    // The words of its last line fade out before them where they reach the fade, 20 px before them:
    // this one ends before it and keeps its sharpness (a mask takes it; chat-thought-link has one
    // that reaches).
    await measureWords(page);
    const shown = await thought.evaluate((el) => {
      const foot = el.querySelector('[data-message-foot]');
      const last = el.querySelector('[data-thought-text] .md > :last-child');
      const [f, b] = [foot, last].map((e) => e.getBoundingClientRect());
      return {
        foot: getComputedStyle(foot).clipPath,
        reaches: window.__wordsEnd(last, b.bottom - f.height) > b.right - f.width - 20,
        fades: getComputedStyle(last).maskImage !== 'none',
      };
    });
    same('a thought’s foot under the pointer, and the words under it', shown, {
      foot: 'none',
      reaches: false,
      fades: false,
    });
    same('where it stands: at its last line’s end', (await feet())[0], {
      position: 'absolute',
      band: 0,
      right: 0,
      bottom: 0,
    });
    await page.mouse.move(0, 0);
    await pause(page, 300);
    same('success marks', await page.locator(`${LOG} [data-step] .lucide-circle-check`).count(), 0);
  }),
  // A read under the pointer: its Open file arrow, what came of it ("212 lines") right before its
  // chevron as on every row, together over the end of its words, which fade out before them where
  // they reach them; at rest they take no room and are clipped away, so nothing in the row moves or is
  // cut again as the pointer comes; the other rows' stay clipped away. The keys bring a row's figures
  // as the pointer does.
  'chat-step-hover': checked('chat-step-hover', 'ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line]`).last().click();
    await pause(page, 300);
    const read = page.locator(`${LOG} [data-step="read"]`).first();
    /** Where the row's sign and words stand in it: the pointer moves none of them. */
    const layout = () =>
      read.locator('[data-step-row]').evaluate((row) => {
        const at = row.getBoundingClientRect();
        return [...row.querySelectorAll('[data-step-sign], [data-step-target]')].map((el) => {
          const r = el.getBoundingClientRect();
          return [Math.round(r.left - at.left), Math.round(r.width), Math.round(at.height)];
        });
      });
    const before = await layout();
    const rest = (await quietParts(page)).map(([kind, o]) => `${kind} ${o.join(' ')}`);
    same('what shows at rest', rest.slice(0, 2), ['read 0 0', 'read 0 0']);
    await read.locator('[data-step-row]').hover();
    await pause(page, 300);
    const shown = (await quietParts(page)).map(([kind, o]) => `${kind} ${o.join(' ')}`);
    same('what shows under the pointer', shown.slice(0, 2), ['read 1 1', 'read 0 0']);
    const after = await layout();
    same('the sign and the path stay, as wide', after, before);
    same('the row’s height stays', after.map(([, , h]) => h), before.map(([, , h]) => h));
    const box = async (css) => (await read.locator(css).first().boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const facts = await box('[data-step-facts]');
    const chevron = await box('[data-step-chevron]');
    const gap = chevron.x - (facts.x + facts.width);
    if (gap > 12) throw new Error(`${gap} px between the read's facts and its chevron`);
    const file = await box('[data-step-file]');
    const target = await box('[data-step-target]');
    if (!(file.x > target.x && file.x < facts.x)) throw new Error('the arrow does not stand before the facts');
    // They stand at the row's end, right after its words' room, whose end fades out before them where
    // the words reach the fade, 20 px before them: these end before it and keep their sharpness (a
    // mask takes it).
    await measureWords(page);
    const fading = () =>
      read.locator('[data-step-row]').evaluate((row) => {
        const words = row.querySelector('[data-step-words]');
        const over = row.querySelector('[data-step-over]').getBoundingClientRect();
        return [
          Math.round(over.left - words.getBoundingClientRect().right),
          Math.round(row.getBoundingClientRect().right - over.right),
          window.__wordsEnd(words) > over.left - 20,
          getComputedStyle(words).maskImage !== 'none',
        ];
      });
    same('over the words’ end, which reach no fade', await fading(), [0, 6, false, false]);
    // Words that grow under the pointer up to them fade out before them.
    const retext = (text) =>
      read.locator('[data-step-target]').evaluate((el, to) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node && !node.data.trim()) node = walker.nextNode();
        const was = node.data;
        node.data = to ?? `${'crates/runtime/src/'.repeat(8)}session.rs`;
        return was;
      }, text);
    const path = await retext(null);
    await pause(page, 100);
    same('over the words’ end, which reach the fade', await fading(), [0, 6, true, true]);
    await retext(path);
    await pause(page, 100);
    same('over the words’ end, short again', await fading(), [0, 6, false, false]);
    // What the pointer lights starts after the sign, where the line runs.
    const lit = await box('[data-step-toggle]');
    const sign = await box('[data-step-sign]');
    const lighted = await read
      .locator('[data-step-toggle]')
      .evaluate((el) => getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)');
    if (!lighted) throw new Error('the read under the pointer is not lit');
    if (lit.x < sign.x + sign.width) throw new Error(`the light starts at ${lit.x}, the sign ends at ${sign.x + sign.width}`);
    // Opened, a command's box starts where its row's words do and ends with the row, a little under it.
    await openStep(page, 'bash', 'cargo test');
    const ran = step(page, 'bash', 'cargo test').last();
    const row = (await ran.locator('[data-step-toggle]').boundingBox()) ?? lit;
    const said = (await ran.locator('[data-step-row] [id$="-words"]').boundingBox()) ?? row;
    const body = (await ran.locator('[data-step-body]').boundingBox()) ?? row;
    if (Math.abs(body.x - said.x) > 0.5 || Math.abs(body.x + body.width - (row.x + row.width)) > 0.5)
      throw new Error(`the box stands at ${body.x}–${body.x + body.width}, its row's words at ${said.x}–${row.x + row.width}`);
    if (body.y - (row.y + row.height) < 4) throw new Error(`the box is ${body.y - (row.y + row.height)} px under its row`);
    // The keys: Tab to the second read's row shows its figures, the pointer far away.
    await page.mouse.move(0, 0);
    await read.locator('[data-step-toggle]').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await pause(page, 200);
    const keyed = (await quietParts(page)).map(([kind, o]) => `${kind} ${o.join(' ')}`);
    same('what shows with the keys', keyed.slice(0, 2), ['read 1 1', 'read 0 0']);
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await ran.locator('[data-step-row]').hover();
    await pause(page, 300);
  }),
  // What was planned: the tools loaded by name (asked for by name and found by words), each task
  // by its subject, what happened to it.
  'chat-planned': checked('chat-planned', 'demo,rows-named,open:m1', async (page) => {
    await pause(page, 1500);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line]`).last().click();
    await pause(page, 300);
    const said = async (kind) =>
      page.locator(`${LOG} [data-step="${kind}"] [data-step-row]`).evaluateAll((rows) =>
        rows.map((r) => (r.querySelector('[id$="-words"]')?.textContent ?? '').replace(/\s+/gu, ' ').trim()),
      );
    same('the tools it loaded', (await said('search')).slice(-2), [
      'Loaded tools TaskCreate, TaskUpdate',
      'Loaded tool NotebookEdit',
    ]);
    same('the checklist', (await said('checklist')).slice(-2), [
      'Planned Fix the unchecked IPC result',
      'Completed Fix the unchecked IPC result',
    ]);
    await page.locator(`${LOG} [data-step="search"]`).last().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.mouse.move(0, 0);
    await pause(page, 300);
  }),
  // A thought on the line says its time and the CLI's estimate under it.
  'chat-worklog-thought': mock('ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line]`).last().click();
    await pause(page, 300);
    const thought = await findInChat(page, page.locator(`${LOG} [data-thought="done"]`).first());
    await page.mouse.move(0, 0);
    await pause(page, 300);
    const meta = (await thought.locator('[data-message-meta]').textContent())?.trim() ?? '';
    if (!/^\d+s · ≈[\d,.]+k? tokens$/u.test(meta)) throw new Error(`the thought says "${meta}"`);
  }),
  // A path at the end of a thought's last line (put there: no mocked thought ends on one). Under the
  // pointer the thought's time stands over the line's end, yet a press on the path there is the
  // path's; the keys on the path leave its line whole and its ring seen, and bring the time only on
  // the thought itself or on its Copy.
  'chat-thought-link': checked('chat-thought-link', 'ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line]`).last().click();
    await pause(page, 300);
    const thought = page.locator(`${LOG} [data-thought="done"]`).first();
    await thought.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.mouse.move(0, 0);
    await pause(page, 300);
    // The path as far right as the line goes.
    await thought.evaluate((el) => {
      const last = el.querySelector('[data-thought-text] .md > :last-child');
      const link = document.createElement('button');
      link.className = 'md-path inline p-0 text-left';
      link.setAttribute('data-path-link', '');
      link.setAttribute('data-scene-link', '');
      link.textContent = 'session.rs';
      link.addEventListener('click', () => (link.dataset.pressed = String(Number(link.dataset.pressed ?? 0) + 1)));
      const words = document.createTextNode('');
      last.append(' ', words, link);
      let top = link.getBoundingClientRect().top;
      for (let i = 0; i < 400; i++) {
        words.textContent += ' x';
        const at = link.getBoundingClientRect().top;
        if (at > top + 2) {
          words.textContent = words.textContent.slice(0, -2);
          break;
        }
        top = at;
      }
    });
    /** How the thought stands: its foot shown, its last line fading, where the keys are, the path's ring. */
    const state = () =>
      thought.evaluate((el) => {
        const link = el.querySelector('[data-scene-link]');
        const foot = el.querySelector('[data-message-foot]');
        const last = el.querySelector('[data-thought-text] .md > :last-child');
        return {
          foot: getComputedStyle(foot).clipPath === 'none',
          fades: getComputedStyle(last).maskImage !== 'none',
          keys: document.activeElement === link ? 'path' : (document.activeElement?.getAttribute('aria-label') ?? ''),
          ring: getComputedStyle(link).outlineStyle !== 'none',
        };
      });
    // The pointer on the thought: where its time stands over the path, a press is the path's.
    const text = await thought.locator('[data-thought-text]').boundingBox();
    if (!text) throw new Error('the thought has no box');
    await page.mouse.move(text.x + 8, text.y + 6);
    await pause(page, 300);
    const spot = await thought.evaluate((el) => {
      const link = el.querySelector('[data-scene-link]').getBoundingClientRect();
      const meta = el.querySelector('[data-message-meta]').getBoundingClientRect();
      const left = Math.max(link.left, meta.left);
      const right = Math.min(link.right, meta.right);
      return right - left < 4 ? null : { x: (left + right) / 2, y: link.top + link.height / 2 };
    });
    if (!spot) throw new Error('the thought’s time does not stand over the path');
    // The line runs to the thought's end: its words fade out before the time.
    const pointed = await state();
    same('under the pointer', [pointed.foot, pointed.fades], [true, true]);
    same(
      'what stands under the pointer where the time is over the path',
      await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.hasAttribute('data-scene-link') ?? false, spot),
      true,
    );
    await page.mouse.click(spot.x, spot.y);
    same('the press on it', await thought.locator('[data-scene-link]').getAttribute('data-pressed'), '1');
    // The keys on the path: nothing stands over it, its line is whole, its ring seen.
    await page.mouse.move(0, 0);
    await thought.locator('[data-thought-text]').focus();
    await page.keyboard.press('Tab');
    await pause(page, 200);
    same('the keys on the path', await state(), { foot: false, fades: false, keys: 'path', ring: true });
    // On Copy, after it: the foot shows.
    await page.keyboard.press('Tab');
    await pause(page, 200);
    const copy = await state();
    same('the keys on Copy', [copy.foot, copy.keys], [true, 'Copy thought']);
    // On the thought itself (Alt+Up and Alt+Down bring them there): the foot shows.
    await thought.locator('[data-thought-text]').focus();
    await pause(page, 200);
    same('the keys on the thought', (await state()).foot, true);
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  }),
  // The pointer makes no row taller, not even the one under it (a thought's time and Copy stand over
  // its last line): over each row of the opened work and each message (the buttons under them are
  // made on the way), every row in view keeps its height, and away from them too.
  'chat-hover-still': checked('chat-hover-still', 'ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line]`).last().click();
    await pause(page, 300);
    await page.locator(`${LOG} [data-work-line]`).last().evaluate((el) => el.scrollIntoView({ block: 'start' }));
    // The rows at rest: the pointer left where the click was, over whichever row scrolled there.
    await page.mouse.move(0, 0);
    await pause(page, 300);
    const heights = () =>
      page.locator(`${LOG} [data-key]`).evaluateAll((els) => els.map((el) => [el.dataset.key, el.getBoundingClientRect().height]));
    const before = new Map(await heights());
    const view = page.viewportSize()?.height ?? 0;
    const over = page.locator(`${LOG} [data-on-line], ${LOG} [data-message-group]`);
    let hovered = 0;
    for (let i = 0, n = await over.count(); i < n; i++) {
      const box = await over.nth(i).boundingBox();
      if (!box || box.y < 0 || box.y + 12 > view) continue;
      await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 12));
      await pause(page, 120);
      hovered++;
      // What shows under the pointer stands over the row, out of its lines: no row grows.
      for (const [key, height] of await heights()) {
        const was = before.get(key);
        if (was === undefined) continue;
        if (Math.abs(height - was) > 0.5)
          throw new Error(`the pointer over row ${i} made ${key} ${height} px high, ${was} before`);
      }
    }
    if (hovered < 5) throw new Error(`only ${hovered} rows were in view`);
    await page.mouse.move(0, 0);
    await pause(page, 200);
    // Away from them, every row has its height of before.
    for (const [key, height] of await heights()) {
      const was = before.get(key);
      if (was !== undefined && Math.abs(was - height) > 0.5)
        throw new Error(`away from the rows ${key} is ${height} px high, ${was} before`);
    }
  }),
  // While the turn runs its work is folded: its line says Working with the turn's clock and tokens,
  // nothing else. Opened, the same words, the work growing on its line, the test run last with its
  // spinner, its clock and Run in background.
  ...both('chat-worklog-live', 'ref,worklog,worklog-live,open:done', async (page) => {
    await pause(page, 2600);
    await scrollChat(page, 1);
    await page.mouse.move(0, 0);
    await pause(page, 300);
    const line = page.locator(`${LOG} [data-work="live"]`).last();
    same('the running line is folded', await line.locator('[data-work-line]').getAttribute('aria-expanded'), 'false');
    if (!/^Working \d+:\d\d · [\d,.]+k? tokens$/u.test(await words(line)))
      throw new Error(`the folded running line says "${await words(line)}"`);
    await openLive(page);
    if (!/^Working \d+:\d\d · [\d,.]+k? tokens$/u.test(await words(line)))
      throw new Error(`the running line says "${await words(line)}"`);
    const running = page.locator(`${LOG} [data-step="bash"][data-mark="working"]`).last();
    const clock = await running.locator('[data-step-time]').textContent();
    if (!/^\s*\d+:\d\d\s*$/u.test(clock ?? '')) throw new Error(`the running step says no time (${clock})`);
    await running.locator('[data-run-in-background]').waitFor({ timeout: 5_000 });
  }),
  // Something failed: the folded line says so in red; opened, the step's sign is red, its row says no
  // code, and opened in place its body ends with the exit code.
  ...both('chat-worklog-failed', 'ref,worklog,worklog-failed,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    const line = page.locator(`${LOG} [data-work-line]`).last();
    same('the line', await words(line), 'Worked 1m 34s · 6k tokens · 1 failed');
  }),
  ...both('chat-worklog-failed-open', 'ref,worklog,worklog-failed,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line]`).last().click();
    await pause(page, 300);
    const failed = page.locator(`${LOG} [data-step="bash"][data-mark="failed"]`);
    same('the failed step', await failed.count(), 1);
    await failed.locator('[data-step-toggle]').click();
    await pause(page, 200);
    const says = await words(failed.locator('[data-step-row]'));
    if (/exit|failed/iu.test(says)) throw new Error(`the failed step's row says "${says}"`);
    same('its exit code', (await failed.locator('[data-step-exit]').textContent())?.trim(), 'Exit code 101');
    await failed.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.mouse.move(0, 0);
    await pause(page, 300);
  }),
  // A thought that streams says its time and the CLI's estimate under it, both growing.
  'chat-live-thinking': checked('chat-live-thinking', 'demo,thinking,open:m1', async (page) => {
    await openLive(page);
    await page.locator(`${LOG} [data-thought="live"] [data-message-meta]`).waitFor({ timeout: 10_000 });
    await pause(page, 1_500);
    const before = await thoughtCount(page);
    await pause(page, 1_800);
    const after = await thoughtCount(page);
    if (!/^\d+:\d\d · ≈[\d,.]+k? tokens$/u.test(after.line)) throw new Error(`the thought says "${after.line}"`);
    if (!(after.tokens > before.tokens)) throw new Error(`the count did not grow: ${before.tokens}, ${after.tokens}`);
  }),
  // A command that runs: its step on the opened line counts its own time.
  'chat-live-tool': checked('chat-live-tool', 'demo,live-tool,open:m1', async (page) => {
    await openLive(page);
    const running = page.locator(`${LOG} [data-step="bash"][data-mark="working"]`, { hasText: 'cargo test' });
    await running.waitFor({ timeout: 15_000 });
    await pause(page, 600);
    const clock = running.locator('[data-step-time]');
    const before = await clock.textContent();
    await pause(page, 1_500);
    const after = await clock.textContent();
    if (before === after) throw new Error(`the step's clock stood at ${after}`);
    // Its clock is a figure: away from the pointer it waits for it, clipped away over the end of the
    // step's words (never only made clear, which would draw it in a layer of its own over the step's
    // spinner); Run in background stays, after them.
    await page.mouse.move(0, 0);
    await pause(page, 200);
    same(
      'the running step at rest',
      await running.evaluate((el) => {
        const over = el.querySelector('[data-step-over]');
        const facts = el.querySelector('[data-step-facts]');
        const move = el.querySelector('[data-run-in-background]');
        return [
          getComputedStyle(over).clipPath !== 'none',
          getComputedStyle(facts).opacity,
          over.contains(facts),
          getComputedStyle(move).opacity,
          move.getBoundingClientRect().left >= over.getBoundingClientRect().right,
        ];
      }),
      [true, '1', true, '1', true],
    );
  }),
  // Copy stands under the chat's last answer, with nothing pointed at.
  'chat-foot': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    const seen = await page
      .locator('[data-message-actions="always"] [data-message-copy]')
      .last()
      .evaluate((el) => {
        for (let at = el; at; at = at.parentElement)
          if (Number(getComputedStyle(at).opacity) < 1) return false;
        return el.getBoundingClientRect().width > 0;
      });
    if (!seen) throw new Error('Copy does not stand under the last answer');
  }),
  // Copy says "Copied" at itself after the click, the pointer gone from it.
  'chat-foot-copied': checked('chat-foot-copied', 'ref,open:done', async (page) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await pause(page, 700);
    await page.locator('[data-message-actions="always"] [data-message-copy]').last().click();
    await page.mouse.move(0, 0);
    await pause(page, 200);
    same('the tooltip', (await page.locator('[role="tooltip"][data-state="open"]').textContent())?.trim(), 'Copied');
    same('the clipboard', (await page.evaluate(() => navigator.clipboard.readText())).length > 0, true);
  }),
  // An agent's Open on its step opens the Agents panel on it.
  'chat-agents-line': mock('ref,open:working', async (page) => {
    await pause(page, 700);
    await openLive(page);
    // Open shows over the end of its step's words with the pointer on the step.
    await page.locator('[data-step-row]', { has: page.locator('[data-step-agent]') }).last().hover();
    await page.locator('[data-step-agent]').last().click();
    await pause(page, 600);
    if ((await page.locator('[data-panel="agents"]').count()) === 0)
      throw new Error('the Agents panel did not open');
  }),

  // How a turn ends badly: one line, its words, the CLI's sentence, at most one action.
  ...Object.fromEntries(
    CAUSES.map((cause) => [
      `chat-failed-${cause}`,
      mock(`ref,chat-failed:${cause},open:limit`, (page) => pause(page, 700)),
    ]),
  ),

  // A line's action goes with what it does (a message goes out): the focus stays in the transcript.
  ...Object.fromEntries(
    ['overloaded', 'contextFull'].map((cause) => [
      `chat-failed-${cause}-act`,
      mock(`ref,chat-failed:${cause},open:limit`, async (page) => {
        await pause(page, 700);
        await page.locator('[data-line-action]').last().click();
        await pause(page, 600);
        const at = await page.evaluate(() => {
          const el = document.activeElement;
          return !el || el === document.body ? 'body' : (el.getAttribute('role') ?? el.tagName);
        });
        if (at === 'body') throw new Error('the focus fell to the page');
      }),
    ]),
  ),
  // What the CLI no longer has goes on as a summary, in the chat's own account (Claude Work).
  'chat-failed-start-act': mock('ref,chat-failed:start,open:limit', async (page) => {
    await pause(page, 700);
    await page.locator('[data-line-action]').last().click();
    await page.locator('[data-handoff-dialog="refwork"] [data-handoff-text]').waitFor();
    await pause(page, 600);
  }),

  // The dock: a message in the queue.
  'chat-queue': mock('ref,chat-queue,open:working', (page) => pause(page, 700)),

  // A turn of 2,000 calls is one line; opened, 2,000 steps on it take no long frame, and the frames
  // while it scrolls are told.
  'chat-long': mock('ref,chat-long,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    const line = page.locator(`${LOG} [data-work-line][aria-expanded="false"]`).last();
    const longest = await longestFrame(page, () => line.click());
    console.log(`ui-snapshot: a line of 2,000 steps opened, longest frame ${longest.toFixed(1)} ms`);
    if (longest > 50) throw new Error(`opening a line of 2,000 steps took a frame of ${longest.toFixed(1)} ms`);
    await scrollChat(page, 0);
    // No frame over 16 ms while it scrolls, down from the top.
    const scroller = page.getByRole('log', { name: 'Conversation' });
    for (const [how, by, steps] of SPEEDS)
      console.log(`ui-snapshot: scrolling 2,000 steps, ${how}: ${said(await wheelScroll(page, scroller, by, steps))}`);
  }),

  // A chat of 5,000 items opens under 150 ms of script.
  'chat-open-5k': mock('long-5k,open:m2', async (page) => {
    await pause(page, 1200);
    const row = page.locator('[data-side-list] [data-chat-row="m1"]');
    let shown = 0;
    const script = await scriptTime(page, async () => {
      const at = Date.now();
      await row.click();
      await page.locator('[data-tab-view]:not([inert]) [role="log"] [data-key]').first().waitFor();
      shown = Date.now() - at;
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    });
    console.log(`ui-snapshot: opening 5,000 items, ${script.toFixed(0)} ms of script, shown in ${shown} ms`);
  }),

  // A timeline of 10,000 items scrolls at 60 fps, up from its end.
  'chat-scroll-10k': mock('long-10k,open:m1', async (page) => {
    await pause(page, 1500);
    const scroller = page.getByRole('log', { name: 'Conversation' });
    for (const [how, by, steps] of SPEEDS)
      console.log(`ui-snapshot: scrolling 10,000 items, ${how}: ${said(await wheelScroll(page, scroller, -by, steps))}`);
  }),

  // Nothing moves what is read: scrolled up while a reply streams and ends, nothing in view moves.
  'chat-fold-holds': mock('demo,working,open:m1', async (page) => {
    await pause(page, 1500);
    await scrollChat(page, 0.5);
    await pause(page, 400);
    await expectStill(page, () => pause(page, 9000));
    await page.getByRole('button', { name: 'To the end' }).click();
    await pause(page, 600);
  }),
  // "To the end" goes once the end shows: pressed with Enter, it leaves the keys in the conversation.
  'chat-to-end-keys': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    const log = page.locator(LOG);
    const box = await log.boundingBox();
    if (!box) throw new Error('no conversation');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -1500);
    const button = page.getByRole('button', { name: 'To the end' });
    await button.waitFor();
    await button.focus();
    await page.keyboard.press('Enter');
    await button.waitFor({ state: 'detached' });
    await pause(page, 300);
    const at = await page.evaluate(() => document.activeElement?.getAttribute('role') ?? 'the page');
    if (at !== 'log') throw new Error(`the focus went to ${at}, not the conversation`);
  }),
  // "Show all" under a long message goes with its click: the keys go to the message it opened.
  'chat-show-all-keys': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('textarea[aria-label="Message"]').click();
    for (let i = 1; i <= 16; i++) {
      await page.keyboard.type(`Line ${i} of a long message`);
      if (i < 16) await page.keyboard.press('Shift+Enter');
    }
    await page.keyboard.press('Enter');
    const more = page.locator('[data-user-message] [data-show-all]').last();
    await more.waitFor();
    await more.focus();
    await page.keyboard.press('Enter');
    await more.waitFor({ state: 'detached' });
    await pause(page, 300);
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      return el?.hasAttribute('data-message') ? el.textContent?.includes('Line 16') : (el?.tagName ?? 'the page');
    });
    if (at !== true) throw new Error(`the focus went to ${at}, not the message`);
  }),
  // The view is the user's (2.20): the wheel, the scrollbar and the keys move it, and it stays where
  // it was left while the rows that come into view are measured. Alt+Up and Alt+Down go from message
  // to message, answers among them, and bring each into view; Shift+F10 opens the focused one's menu.
  'chat-scroll': mock('ref,chat-long,open:done', async (page, { resize }) => {
    await resize(1440, 600);
    await pause(page, 900);
    // The turn of 2,000 steps opened: a conversation many screens long.
    await page.locator(`${LOG} [data-work-line][aria-expanded="false"]`).last().click();
    await pause(page, 600);
    const log = page.locator(LOG);
    const box = await log.boundingBox();
    if (!box) throw new Error('no conversation');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const top = () => log.evaluate((el) => el.scrollTop);
    /** `what` moved the view, and it stays there. */
    const moved = async (what, before) => {
      await pause(page, 300);
      const now = await top();
      if (Math.abs(now - before) < 40) throw new Error(`${what} did not move the view (${before} to ${now})`);
      await pause(page, 900);
      const later = await top();
      if (Math.abs(later - now) > 1) throw new Error(`after ${what} the view went from ${now} to ${later}`);
      return later;
    };
    let at = await top();
    await page.mouse.wheel(0, -600);
    at = await moved('a wheel up', at);
    await page.mouse.wheel(0, 360);
    at = await moved('a wheel down', at);
    // The scroll bar's thumb, found with the pointer in the strip along the edge, dragged down.
    await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2);
    await pause(page, 200);
    const thumb = await page.locator('.scroll-layer > .scroll-bar[data-shown] > .scroll-thumb').boundingBox();
    if (!thumb) throw new Error('no scroll bar with the pointer at the edge of the conversation');
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    await page.mouse.down();
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2 + 120, { steps: 6 });
    await page.mouse.up();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    at = await moved('the scroll bar', at);
    await log.focus();
    await page.keyboard.press('PageUp');
    at = await moved('PageUp', at);
    await page.keyboard.press('Home');
    at = await moved('Home', at);
    // The chat's head stands on its line, at the top as scrolled: every pane head keeps it.
    const closed = () =>
      log.evaluate((el) => {
        const head = el.closest('[data-pane]')?.querySelector('[data-chat-head]');
        const line = head ? getComputedStyle(head).boxShadow !== 'none' : 'no head';
        return `${el.scrollTop > 0 ? 'scrolled' : 'top'} ${line}`;
      });
    same('the top of the conversation', await closed(), 'top true');
    await page.keyboard.press('End');
    at = await moved('End', at);
    same('the conversation scrolled', await closed(), 'scrolled true');
    // The answer, then the message of its turn over the line of its 2,000 steps.
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        const row = el?.closest('[data-key]');
        const view = el?.closest('[role="log"]')?.getBoundingClientRect();
        const box = el?.getBoundingClientRect();
        return {
          key: row?.getAttribute('data-key') ?? null,
          message: el?.hasAttribute('data-message') ?? false,
          shown: Boolean(view && box && box.bottom > view.top && box.top < view.bottom),
        };
      });
    await page.keyboard.press('Alt+ArrowUp');
    await pause(page, 400);
    const answer = await focused();
    if (!answer.message || !answer.key?.startsWith('t:') || !answer.shown)
      throw new Error(`Alt+Up did not focus the last answer: ${JSON.stringify(answer)}`);
    await page.keyboard.press('Shift+F10');
    await pause(page, 300);
    if (!(await page.getByRole('menuitem', { name: 'Copy answer' }).isVisible()))
      throw new Error('Shift+F10 did not open the answer’s menu');
    await page.keyboard.press('Escape');
    await pause(page, 300);
    await page.keyboard.press('Alt+ArrowUp');
    at = await moved('Alt+Up', at);
    const message = await focused();
    if (!message.message || !message.key?.startsWith('user:') || !message.shown)
      throw new Error(`Alt+Up did not bring the message into view: ${JSON.stringify(message)}`);
    await page.keyboard.press('Shift+F10');
    await pause(page, 300);
    if (!(await page.getByRole('menuitem', { name: 'Copy', exact: true }).isVisible()))
      throw new Error('Shift+F10 did not open the message’s menu');
    await page.keyboard.press('Escape');
    await pause(page, 300);
  }),
  // A line of work opened keeps what is read where it is, and so does a step opened on it.
  'chat-open-holds': mock('ref,chat-long,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
    await page.locator(`${LOG} [data-work-line][aria-expanded="false"]`).last().click();
    await pause(page, 400);
    await scrollChat(page, 0.5);
    // A step in the middle of the view.
    const toggle = await page.evaluate((log) => {
      const view = document.querySelector(log)?.getBoundingClientRect();
      const all = [...document.querySelectorAll(`${log} [data-step-toggle][aria-expanded="false"]`)];
      return all.findIndex((el) => {
        const box = el.getBoundingClientRect();
        return view !== undefined && box.top > view.top + view.height / 3 && box.bottom < view.bottom;
      });
    }, LOG);
    if (toggle < 0) throw new Error('no step to open in view');
    await expectStill(page, async () => {
      await page.locator(`${LOG} [data-step-toggle][aria-expanded="false"]`).nth(toggle).click();
      await pause(page, 400);
    });
  }),

  // The smallest window, with a panel beside the chat.
  // An answer of every kind of Markdown (flag `md`), in both themes and in the narrow window: each
  // block stands inside the answer's column (a wide code line or table scrolls in its own box) and
  // the formulas are drawn.
  ...Object.fromEntries(
    [
      ['chat-markdown', 'demo,md,open:m1', null],
      ['chat-markdown-light', 'demo,md,theme:light,open:m1', null],
      ['chat-markdown-narrow', 'demo,md,open:m1', [900, 560]],
    ].map(([name, flags, size]) => [
      name,
      checked(name, flags, async (page, { resize }) => {
        if (size) await resize(...size);
        await pause(page, 900);
        const answer = page.locator('[data-answer-message]').last();
        await answer.scrollIntoViewIfNeeded();
        await page.locator('[data-math="drawn"]').last().waitFor({ timeout: 5000 });
        const out = await answer.evaluate((message) => {
          const md = message.querySelector('.md');
          if (!md) return ['no Markdown in the answer'];
          const edge = md.getBoundingClientRect();
          const off = [];
          for (const block of md.querySelectorAll(':scope > *, li, th, td')) {
            const b = block.getBoundingClientRect();
            if (b.width === 0) continue;
            if (b.left < edge.left - 0.5 || b.right > edge.right + 0.5)
              off.push(`<${block.tagName.toLowerCase()}> ${Math.round(b.left)}..${Math.round(b.right)} out of ${Math.round(edge.left)}..${Math.round(edge.right)}`);
          }
          if (md.querySelectorAll('[data-math="drawn"]').length !== 2) off.push('the formulas are not drawn');
          return off;
        });
        same('what stands out of the answer', out, []);
        // One rhythm: 8 px between any two blocks but a heading (more over it, less under it); the
        // head row of a table as high as its body's rows.
        const rhythm = await answer.evaluate((message) => {
          const blocks = [...message.querySelector('.md').children];
          const off = [];
          for (let i = 1; i < blocks.length; i++) {
            const [a, b] = [blocks[i - 1], blocks[i]];
            if (/^H\d$/.test(a.tagName) || /^H\d$/.test(b.tagName)) continue;
            const gap = b.getBoundingClientRect().top - a.getBoundingClientRect().bottom;
            if (Math.abs(gap - 8) > 0.5) off.push(`${a.tagName.toLowerCase()} to ${b.tagName.toLowerCase()}: ${gap}`);
          }
          const rows = [...message.querySelectorAll('.md tr')].map((r) => r.getBoundingClientRect().height);
          if (rows.some((h) => Math.abs(h - rows.at(-1)) > 1)) off.push(`the table's rows: ${rows.join(', ')}`);
          return off;
        });
        same('the gaps between the blocks', rhythm, []);
        await pause(page, 300);
      }),
    ]),
  ),
  // The images of a chat (flag `images`): the one the user sent over their message, the screenshot a
  // tool took under its step; and the same once their thumbnails are no longer kept.
  ...Object.fromEntries(
    [
      ['chat-images', 'demo,images,open:m1'],
      ['chat-images-light', 'demo,images,theme:light,open:m1'],
      ['chat-images-gone', 'demo,images,images-gone,open:m1'],
    ].map(([name, flags]) => [
      name,
      mock(flags, async (page) => {
        await pause(page, 900);
        await scrollChat(page, 1);
        await openWork(page);
        await scrollChat(page, 1);
        await pause(page, 600);
      }),
    ]),
  ),
  'chat-narrow': mock('ref,bare,open:done,panel:changes', async (page, { resize }) => {
    await resize(900, 560);
    await pause(page, 600);
  }),
  // Forced colours drop the gradient the dock's ground is painted with: the rail's plates still stand
  // on a ground of the system's colour, never over the rows passing under them.
  'chat-dock-forced': checked('chat-dock-forced', 'demo,open:m1', async (page) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await openWork(page);
    await pause(page, 400);
    const ground = await page
      .locator('[data-dock-float] > [data-dock]')
      .evaluate((dock) => {
        const s = getComputedStyle(dock, '::before');
        // A colour with no alpha of its own is opaque ("rgb(…)").
        return { painted: s.backgroundColor.startsWith('rgb('), faded: s.maskImage !== 'none' };
      });
    same('the ground under the rail', ground, { painted: true, faded: true });
  }),

  // The chat menu, renaming, and what its items do.
  'chat-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-menu-light': mock('demo,theme:light,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-menu-archived': mock('demo,archived,open:m3', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-rename': mock('demo,open:m1', async (page) => {
    await renameChat(page);
    await pause(page, 300);
  }),
  // Archive at once: New chat of the project, the notice with Undo under its words, its label as far
  // from the card's foot as the words' letters from its top (the ghost gives back its padding).
  'chat-archive': checked('chat-archive', 'demo,open:m2', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 900);
    const { over, under } = await page.locator('[data-overlay="notice"]').evaluate((card) => {
      const letters = (el) => {
        const range = document.createRange();
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let top = Infinity;
        let bottom = -Infinity;
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          if (!node.nodeValue.trim()) continue;
          range.selectNodeContents(node);
          for (const r of range.getClientRects()) {
            top = Math.min(top, r.top);
            bottom = Math.max(bottom, r.bottom);
          }
        }
        return { top, bottom };
      };
      const box = card.getBoundingClientRect();
      const undo = [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Undo');
      return {
        over: letters(card.querySelector('[data-notice-text]')).top - box.top,
        under: box.bottom - letters(undo).bottom,
      };
    });
    if (Math.abs(over - under) > 1) throw new Error(`Undo stands ${under} px over the foot, the words ${over} under the top`);
  }),
  // While a turn runs it asks first and lists what stops.
  'chat-archive-ask': mock('demo,queued,open:m1', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 600);
  }),
  'chat-archive-ask-light': mock('demo,queued,theme:light,open:m1', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 600);
  }),
  // Agents, a command and a wakeup: each is listed.
  'chat-archive-ask-background': mock('act,open:m1', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 600);
  }),
  // An archived chat opened from Search: the bar in place of the composer.
  'chat-archived': mock('demo,archived,open:m3', (page) => pause(page, 800)),
  'chat-archived-light': mock('demo,archived,theme:light,open:m3', (page) => pause(page, 800)),
  // Its notice in the side bar's foot: "Exported" whole on its line, Show in Explorer under it.
  'chat-export': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Export/);
    await pause(page, 900);
    const lines = await page
      .locator('[data-notice] [data-notice-text]')
      .evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    if (lines !== 1) throw new Error(`"Exported" takes ${lines} lines`);
  }),
  'chat-delete': mock('demo,archived,open:m3', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Delete/);
    await pause(page, 500);
  }),
  // Fork from here is in the menu of the chat's last message.
  'fork-here': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    const last = await findInChat(page, page.locator('[data-user-message] [data-measure="bubble"]'));
    await last.click({ button: 'right' });
    await pause(page, 400);
  }),
  // Its divider: the dot before the time as far from the time as from the words before it.
  'fork-chat': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 1200);
    const time = page.locator(`${LOG} [data-divider="branched"] [data-divider-time]`).first();
    await time.scrollIntoViewIfNeeded();
    const gaps = await time.evaluate((el) => {
      const [dot, stamp] = el.children;
      const before = el.previousElementSibling;
      if (!dot || !stamp || !before) return null;
      const range = document.createRange();
      range.selectNodeContents(dot);
      const ink = range.getBoundingClientRect();
      return [
        Math.round(ink.left - before.getBoundingClientRect().right),
        Math.round(stamp.getBoundingClientRect().left - ink.right),
      ];
    });
    if (!gaps || gaps[0] !== gaps[1]) throw new Error(`the time's dot stands ${JSON.stringify(gaps)} from its sides`);
  }),
  // Fork under an earlier answer, shown with the pointer: the new chat's history ends at that answer.
  'fork-answer': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    // The newest answer before the last one: its Fork shows under the pointer.
    const earlier = page
      .locator(`${LOG} [data-answer-message]`)
      .filter({ has: page.locator('[data-message-actions="hover"]') })
      .last();
    await earlier.scrollIntoViewIfNeeded();
    await earlier.hover();
    const box = await earlier.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 2);
    const fork = page.locator(`${LOG} [data-message-actions="hover"] [data-message-fork]`).last();
    await fork.waitFor({ timeout: 5_000 });
    await fork.click();
    await page.locator('[data-divider="branched"]').first().waitFor({ timeout: 5_000 });
    await pause(page, 1200);
  }),
  // Fork in the chat menu: the new chat shows its parent's history and a composer, no "Loading…".
  'chat-fork': mock('demo,open:m2', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Fork/);
    await pause(page, 1500);
  }),
  // A fork of a fork: named after its parent's name in the sidebar, its tab and its divider.
  'fork-of-fork': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Fork/);
    await pause(page, 1500);
    const rows = await page.locator('[data-chat-row]').allInnerTexts();
    if (!rows.some((r) => r.includes('Fork of Fork of')))
      throw new Error(`no row names the fork of a fork: ${rows.join(' | ')}`);
    await page.locator(LOG).evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 600);
    const links = await page
      .locator('[data-divider="branched"]')
      .evaluateAll((els) => els.map((e) => (e.textContent ?? '').replace(/\s+/gu, ' ').trim()));
    if (!links.some((l) => l.includes('Forked from Fork of')))
      throw new Error(`no divider names the parent fork: ${links.join(' | ')}`);
    await page.locator('[data-divider="branched"]').last().scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  'fork-lineage-top': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 1200);
    await page.locator(LOG).evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 600);
  }),
  'chat-starting': mock('starting,open:m1', (page) => pause(page, 500)),
  'chat-exited': mock('open:m4', (page) => pause(page, 500)),
  'chat-error': mock('error,open:m5', (page) => pause(page, 500)),
  'usage-report': mock('demo,usage-report,open:m1', async (page) => {
    await pause(page, 700);
    await scrollChat(page, 1);
  }),

  // The frame budget while a long chat streams fast (rAF p95 < 16 ms), and what one event
  // batch costs in a chat of 4,000 items (under 4 ms over 2,000 items). The mocks deliver
  // each delta as a batch of its own, from a timer; the timeline takes it there and applies what came
  // in the next animation frame.
  perf: mock('perf,open:m1', async (page) => {
    await pause(page, 1200);
    const p95 = await framesP95(page, 300);
    console.log(`ui-snapshot: streaming rAF p95 ${p95.toFixed(1)} ms`);
    const spread = (ms) => {
      const at = (q) => ms[Math.min(ms.length - 1, Math.floor(ms.length * q))] ?? 0;
      return `${ms.length}, p50 ${at(0.5).toFixed(2)} ms, p95 ${at(0.95).toFixed(2)} ms, longest ${at(1).toFixed(2)} ms`;
    };
    const batches = await tasksOf(page, () => pause(page, 3000), 'TimerFire');
    console.log(`ui-snapshot: batches taken into 4,000 items: ${spread(batches)}`);
    const frames = await tasksOf(page, () => pause(page, 3000), 'FireAnimationFrame');
    console.log(`ui-snapshot: frames that apply them: ${spread(frames)}`);
  }),
};
