#!/usr/bin/env node
// Captures what the Dardanus UI shows (brief 12.7). Debug builds only: start the app with
// DARDANUS_DEV_CDP=1 so its main webview listens for CDP on 127.0.0.1:9222, then run
//
//   node scripts/ui-snapshot.mjs [--name=<prefix>] [--wait=<ms>] [--no-reload]
//                                [--size=<width>x<height>]
//                                [--click=<css>] [--hover=<css>] [--press=<key, e.g. Control+Comma>]
//                                [--type=<text>] [--select=<css>::<value>] ...
//   node scripts/ui-snapshot.mjs --scenario=<name>[,<name>...] | --scenario=all | --list
//   node scripts/ui-snapshot.mjs --scenario=mocks   (every scenario that uses the dev mocks)
//   node scripts/ui-snapshot.mjs --mocks=<flags> [actions]   (one capture with the dev mocks)
//
// Writes to target/ui/ (git-ignored):
//   <prefix>screenshot.png  the window content
//   <prefix>dom.txt         the visible text (document.body.innerText)
//   <prefix>aria.txt        the accessibility tree (roles and names)
//   <prefix>console.txt     console messages and CSP violations seen during the run
// By default the page is reloaded first so load-time messages (CSP errors) are captured.
// Actions run in the order given, after the load. A scenario is a named sequence of
// actions (see SCENARIOS) and uses its name as the prefix; each starts from a reload.
// --size emulates a viewport (e.g. 900x560, the window's minimum) for the capture only.
// Scenarios with `mocks` load the page with `?devMocks=<flags>`: the debug build's dev
// mocks (apps/desktop/src/lib/dev) stand in for the core and the session runtime, so every
// sessions-UI state can be captured without a CLI. Nothing is sent anywhere but 127.0.0.1.

import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// playwright-core is a devDependency of the desktop app (root package.json keeps scripts only).
const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));
const { chromium } = require('playwright-core');

const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const waitMs = Number(option('wait') ?? 800);
const reload = !args.includes('--no-reload');
const endpoint = 'http://127.0.0.1:9222';
const outDir = join(root, 'target', 'ui');

// UI actions, run in the order given after the load.
const actions = args.flatMap((a) => {
  const match = /^--(click|hover|press|type|select)=(.*)$/s.exec(a);
  return match ? [{ kind: match[1], value: match[2] }] : [];
});

const pause = (page, ms = 250) => page.waitForTimeout(ms);
const openPalette = async (page, text = '') => {
  await page.keyboard.press('Control+KeyK');
  await pause(page);
  if (text) await page.keyboard.type(text);
  await pause(page);
};
const openSettings = async (page, section) => {
  await page.keyboard.press('Control+Comma');
  await pause(page);
  if (section) await page.getByRole('navigation', { name: 'Settings sections' }).getByText(section).click();
  await pause(page);
};
const setTheme = async (page, name) => {
  await openPalette(page, `theme ${name}`);
  await page.keyboard.press('Enter');
  await pause(page, 400);
};
const firstProject = (page) => page.locator('[aria-labelledby="projects-heading"] li').first();
const openProjectMenu = async (page, index = 0) => {
  const row = page.locator('[aria-labelledby="projects-heading"] ul > li').nth(index);
  await row.hover();
  await row.getByRole('button', { name: /^Actions for / }).click();
  await pause(page);
};
// The seeded demo data (crates/dardanus-store/examples/seed_ui_demo.rs) has a project
// named "dardanus" with seven live chats.
const expandDardanus = async (page) => {
  await page.getByRole('button', { name: 'dardanus', exact: true }).click();
  await pause(page);
};
const openFirstChat = async (page, nth = 0) => {
  await expandDardanus(page);
  await page.locator('[aria-labelledby="projects-heading"] ul ul button').nth(nth).click();
  await pause(page);
};

// Sessions UI (dev mocks). Each mock scenario is { mocks: '<flags>', run }.
const mock = (mocks, run = async () => {}) => ({ mocks, run });
const typeInComposer = async (page, text) => {
  const box = page.getByRole('textbox', { name: 'Message to Claude Code' });
  await box.click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await pause(page, 500);
};
const openAddAccount = async (page) => {
  await openPalette(page, 'add account');
  await page.keyboard.press('Enter');
  await pause(page, 600);
};
const resumeChat = async (page) => {
  await page
    .getByRole('button', { name: /^(Resume|Restart)$/ })
    .first()
    .click();
  await pause(page, 700);
};
const openChatMenu = async (page) => {
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await pause(page);
};
const signInStep = async (page) => {
  await openAddAccount(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await pause(page, 1000);
};
const checkSignIn = async (page) => {
  await signInStep(page);
  await page.getByRole('button', { name: 'Check sign-in' }).click();
  await pause(page, 500);
};

/** Named sequences: each runs after a reload and writes <name>-*.{png,txt}. */
const SCENARIOS = {
  home: async () => {},
  'home-hover': async (page) => {
    await firstProject(page).hover();
    await pause(page);
  },
  palette: async (page) => openPalette(page),
  'palette-search': async (page) => openPalette(page, 'review'),
  'palette-archived': async (page) => openPalette(page, 'is:archived '),
  'settings-general': async (page) => openSettings(page),
  'settings-accounts': async (page) => openSettings(page, 'Accounts'),
  'settings-projects': async (page) => openSettings(page, 'Projects'),
  'settings-cli': async (page) => openSettings(page, 'Command line'),
  'settings-about': async (page) => openSettings(page, 'About'),
  'link-dialog': async (page) => {
    await openSettings(page, 'About');
    await page.getByRole('button', { name: 'Tauri' }).click();
    await pause(page);
  },
  'account-menu': async (page) => {
    await page.getByRole('button', { name: 'Account menu' }).click();
    await pause(page);
  },
  'project-menu': async (page) => openProjectMenu(page, 1),
  'project-expanded': async (page) => expandDardanus(page),
  'remove-dialog': async (page) => {
    await openProjectMenu(page, 0);
    await page.getByRole('menuitem', { name: /Remove from Dardanus/ }).click();
    await pause(page);
  },
  rename: async (page) => {
    await openProjectMenu(page, 0);
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await pause(page, 400);
  },
  inbox: async (page) => {
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
  },
  warnings: async (page) => {
    await page.getByRole('button', { name: /^Warnings/ }).click();
    await pause(page);
  },
  chat: async (page) => openFirstChat(page),
  'chat-panel': async (page) => {
    await openFirstChat(page, 1);
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await pause(page);
  },
  'chat-split': async (page) => {
    await openFirstChat(page);
    await page
      .getByRole('radio', { name: 'Split' })
      .or(page.getByRole('button', { name: 'Split' }))
      .click();
    await pause(page);
  },
  'sidebar-collapsed': async (page) => {
    await page.keyboard.press('Control+KeyB');
    await pause(page, 400);
  },
  tooltip: async (page) => {
    await page.getByRole('button', { name: /^Hide sidebar/ }).hover();
    await pause(page, 700);
  },
  light: async (page) => setTheme(page, 'light'),
  'light-settings': async (page) => {
    await setTheme(page, 'light');
    await openSettings(page);
  },
  'light-menu': async (page) => {
    await setTheme(page, 'light');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await pause(page);
  },
  narrow: async (page) => {
    await emulateSize(page, 900, 560);
    await pause(page, 400);
  },
  'narrow-chat': async (page) => {
    await emulateSize(page, 900, 560);
    await openFirstChat(page);
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await pause(page);
  },

  // Terminal and chat view (docs/design/ui-sessions.md 2, 3, 5)
  'term-session': mock('running,open:m1', (page) => pause(page, 600)),
  'term-split': mock('running,open:m1,mode:split', (page) => pause(page, 600)),
  'term-timeline': mock('running,open:m1,mode:chat', async (page) => {
    await typeInComposer(page, 'Run the PTY tests');
    await pause(page, 1600);
  }),
  'term-working': mock('working,open:m1', (page) => pause(page, 600)),
  'term-starting': mock('starting,open:m1', (page) => pause(page, 400)),
  'term-bridge-silent': mock('bridge-silent,open:m1,mode:chat', (page) => pause(page, 600)),
  'term-link': mock('running,open:m1', async (page) => {
    // The sample screen prints an address on row 15; a click on it asks first (LinkDialog).
    // Rows are measured from the screen element (WebGL draws no DOM rows).
    const screen = await page.locator('.dardanus-terminal .xterm-screen').first().boundingBox();
    const rows = Number(await page.locator('.dardanus-terminal').first().getAttribute('data-rows'));
    if (screen) {
      const cell = rows > 0 ? screen.height / rows : 15.6;
      await page.mouse.move(screen.x + 80, screen.y + cell * 14.5);
      await pause(page, 200);
      await page.mouse.click(screen.x + 80, screen.y + cell * 14.5);
    }
    await pause(page, 500);
  }),
  'term-light': mock('running,open:m1', async (page) => {
    await setTheme(page, 'light');
    await pause(page, 400);
  }),
  'term-narrow': mock('card-permission,open:m2', async (page) => {
    await emulateSize(page, 900, 560);
    await pause(page, 600);
  }),
  'chat-not-running': mock('open:m3', (page) => pause(page, 300)),
  'chat-error': mock('open:m5', (page) => pause(page, 300)),
  'chat-resumed': mock('open:m3', async (page) => {
    await resumeChat(page);
    await pause(page, 900);
  }),
  'stop-confirm': mock('running,open:m1', async (page) => {
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page);
  }),
  'stop-stuck': mock('running,stop-stuck,open:m1', async (page) => {
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await pause(page, 800);
  }),
  'chat-exited': mock('running,open:m1', async (page) => {
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await pause(page, 900);
  }),

  // Composer outcomes (spec 3)
  'composer-sent': mock('running,open:m1', (page) => typeInComposer(page, 'Run the PTY tests')),
  'composer-held': mock('running,send-held,open:m1,mode:split', (page) => typeInComposer(page, 'Next step')),
  'composer-kept': mock('working,send-kept,open:m1', (page) => typeInComposer(page, 'And then the docs')),
  'composer-queued': mock('working,open:m1', (page) => typeInComposer(page, 'Also update the README')),
  'composer-written': mock('running,send-written,open:m1', (page) => typeInComposer(page, 'Half sent')),
  'composer-warning': mock('running,open:m1', (page) => typeInComposer(page, '!git status')),

  // Interaction cards (spec 4)
  'card-permission': mock('card-permission,open:m2', (page) => pause(page, 500)),
  'card-edit': mock('card-edit,open:m2', (page) => pause(page, 500)),
  'card-edit-json': mock('card-edit,open:m2', async (page) => {
    await page.getByRole('button', { name: 'JSON' }).click();
    await pause(page);
  }),
  'card-write': mock('card-write,open:m2', (page) => pause(page, 500)),
  'card-question': mock('card-question,open:m2', (page) => pause(page, 500)),
  'card-question-errors': mock('card-question,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Submit answers' }).click();
    await pause(page);
  }),
  'card-plan': mock('card-plan,open:m2', (page) => pause(page, 500)),
  'card-elicitation': mock('card-elicitation,open:m2', (page) => pause(page, 500)),
  'card-deny-reason': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Add a reason' }).click();
    await page.getByRole('textbox').last().click();
    await page.keyboard.type('Run only the unit tests');
    await pause(page);
  }),
  'card-answered': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 700);
  }),
  'card-handback': mock('card-permission,open:m2,mode:chat', async (page) => {
    await page.getByRole('button', { name: 'Answer in terminal' }).click();
    await pause(page, 700);
  }),
  'cards-closed': mock('cards-closed,open:m2', (page) => pause(page, 500)),
  'card-stack': mock('card-permission,card-question,open:m2', (page) => pause(page, 500)),
  'inbox-cards': mock('card-permission,card-plan,card-elicitation', async (page) => {
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
  }),
  'inbox-open-card': mock('card-permission,card-plan,card-elicitation', async (page) => {
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
    await page.getByRole('button').filter({ hasText: 'issue-tracker' }).first().click();
    await pause(page, 900);
  }),

  // Refusals (spec 5)
  'refusal-cli': mock('refusal-cli,open:m3', resumeChat),
  'refusal-gate': mock('refusal-gate,open:m3', resumeChat),
  'refusal-identity': mock('refusal-identity,open:m3', resumeChat),
  'refusal-bridge': mock('refusal-bridge,open:m3', resumeChat),
  'refusal-signin': mock('refusal-signin,open:m3', resumeChat),
  'home-refusal': mock('refusal-signin', async (page) => {
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Add a Usage pane');
    await page.keyboard.press('Enter');
    await pause(page, 700);
  }),
  'home-ready': mock('running', (page) => pause(page, 300)),
  'home-start': mock('running', async (page) => {
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Add a Usage pane');
    await page.keyboard.press('Enter');
    await pause(page, 1400);
  }),

  // Accounts (spec 1)
  'add-account': mock('running', async (page) => {
    await openAddAccount(page);
    await pause(page, 400);
  }),
  'add-account-none': mock('no-existing', openAddAccount),
  'add-account-signin': mock('no-existing', signInStep),
  'add-account-result': mock('no-existing', checkSignIn),
  'add-account-adopted': mock('running', async (page) => {
    await openAddAccount(page);
    await pause(page, 400);
    await page.getByRole('button', { name: 'Use it' }).click();
    await pause(page, 500);
  }),
  'add-account-mismatch': mock('no-existing,signin-mismatch', checkSignIn),
  'add-account-changed': mock('no-existing,signin-changed', checkSignIn),
  'add-account-notyet': mock('no-existing,signin-notyet', checkSignIn),
  'settings-accounts-states': mock('accounts', (page) => openSettings(page, 'Accounts')),
  'settings-account-menu': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
  }),
  'settings-account-signout': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Sign out/ }).click();
    await pause(page);
  }),
  'settings-account-edit': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Rename/ }).click();
    await pause(page);
  }),
  'empty-mocks': mock('empty', (page) => pause(page, 300)),

  // Command line (spec 5)
  'settings-cli-ok': mock('running', (page) => openSettings(page, 'Command line')),
  'settings-cli-old': mock('cli-old', (page) => openSettings(page, 'Command line')),
  'settings-cli-missing': mock('cli-missing', (page) => openSettings(page, 'Command line')),
  'dev-tooltip': mock('running', async (page) => {
    await page.getByRole('button', { name: 'DEV', exact: true }).hover();
    await pause(page, 700);
  }),

  // A flood of coloured lines while the frame time is measured (brief 11: rAF p95 < 16 ms).
  flood: mock('flood,open:m1', async (page) => {
    const p95 = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const times = [];
          let last = performance.now();
          const tick = (now) => {
            times.push(now - last);
            last = now;
            if (times.length < 240) requestAnimationFrame(tick);
            else {
              times.sort((a, b) => a - b);
              resolve(times[Math.floor(times.length * 0.95)]);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
    console.log(`ui-snapshot: flood rAF p95 ${Number(p95).toFixed(1)} ms`);
  }),

  // Live scenarios: the real core and session runtime with fake-claude
  // (DARDANUS_DEV_CLAUDE_EXE, docs/design/session-runtime.md "Native helpers"), on a
  // throwaway data root. They change that data root; run them in the order listed.
  'live-add-account': async (page) => {
    await openAddAccount(page);
    await pause(page, 1500);
  },
  'live-signin': async (page) => {
    await openAddAccount(page);
    await pause(page, 1200);
    await page.getByRole('button', { name: 'Continue' }).click();
    await pause(page, 3000);
  },
  'live-signin-done': async (page) => {
    await openAddAccount(page);
    await pause(page, 1200);
    await page.getByRole('button', { name: 'Continue' }).click();
    await pause(page, 3000);
    await page.getByRole('button', { name: 'Check sign-in' }).click();
    await pause(page, 3000);
  },
  'live-signin-again': async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
    await pause(page, 2500);
  },
  'live-signin-check': async (page) => {
    await SCENARIOS['live-signin-again'](page);
    await page.getByRole('button', { name: 'Check sign-in' }).click();
    await pause(page, 3000);
  },
  'live-project': async (page) => {
    // The native folder picker cannot be driven over CDP: add the scratch folder directly.
    const folder = process.env.UI_SNAPSHOT_PROJECT;
    if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT to a scratch folder');
    await page.evaluate((path) => window.__TAURI_INTERNALS__.invoke('project_add', { path }), folder);
    await page.reload({ waitUntil: 'load' });
    await pause(page, 800);
  },
  'live-start': async (page) => {
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Say hello');
    await page.keyboard.press('Enter');
    await pause(page, 4000);
  },
  'live-chat': async (page) => {
    const chats = page.locator('[aria-labelledby="projects-heading"] ul ul button');
    if ((await chats.count()) === 0) {
      await page.getByRole('button', { name: 'ui2-project', exact: true }).click();
      await pause(page);
    }
    await chats.first().click();
    await pause(page, 2500);
  },
  'live-send': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'Hello from the composer');
    await pause(page, 3000);
  },
  'live-perm': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'perm please run the tool');
    await pause(page, 2500);
  },
  'live-perm-allow': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 2500);
  },
  'live-perm-handback': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'perm once more');
    await pause(page, 2000);
    await page.getByRole('button', { name: 'Answer in terminal' }).click();
    await pause(page, 1500);
  },
  'live-held': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'This waits for the dialog');
    await pause(page, 800);
  },
  'live-terminal-answer': async (page) => {
    // The user answers the TUI dialog in the terminal: a key in the focused terminal.
    await SCENARIOS['live-chat'](page);
    await page.locator('.dardanus-terminal').first().click();
    await page.keyboard.press('1');
    await pause(page, 2500);
  },
  'live-timeline': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('radio', { name: 'Chat', exact: true }).click();
    await pause(page, 800);
  },
  'live-stop': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await pause(page, 6000);
  },
  'live-resume': async (page) => {
    await SCENARIOS['live-chat'](page);
    await resumeChat(page);
    await pause(page, 4000);
  },
  'live-accounts': async (page) => openSettings(page, 'Accounts'),
  'live-cli': async (page) => openSettings(page, 'Command line'),
};

// One raw CDP session for viewport emulation, so it can be cleared again (Playwright's
// own setViewportSize cannot be undone on a page it did not create).
let cdp = null;
async function emulateSize(page, width, height) {
  cdp ??= await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 0,
    mobile: false,
  });
}
/** Drops the emulated viewport so the page follows the real window again. */
async function resetViewport() {
  await cdp?.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
}

if (args.includes('--list')) {
  console.log(Object.keys(SCENARIOS).join('\n'));
  process.exit(0);
}

const requested = option('scenario');
const names =
  requested === 'all'
    ? Object.keys(SCENARIOS)
    : requested === 'mocks'
      ? Object.keys(SCENARIOS).filter((n) => typeof SCENARIOS[n] === 'object')
      : (requested?.split(',') ?? []);
const runs = requested
  ? names.map((name) => {
      const scenario = SCENARIOS[name];
      if (!scenario) {
        console.error(`ui-snapshot: unknown scenario ${name}; --list shows them`);
        process.exit(2);
      }
      return typeof scenario === 'function'
        ? { prefix: `${name}-`, run: scenario, mocks: null }
        : { prefix: `${name}-`, run: scenario.run, mocks: scenario.mocks };
    })
  : [
      {
        prefix: option('name') ?? '',
        run: null,
        mocks: option('mocks') ?? null,
      },
    ];

const browser = await chromium.connectOverCDP(endpoint).catch((e) => {
  console.error(`ui-snapshot: cannot reach ${endpoint}; start a debug build with DARDANUS_DEV_CDP=1.`);
  console.error(String(e?.message ?? e));
  process.exit(2);
});

try {
  const pages = browser.contexts().flatMap((c) => c.pages());
  const page =
    pages.find((p) =>
      /^(https?:\/\/tauri\.localhost|tauri:\/\/localhost|http:\/\/localhost:1420)/.test(p.url()),
    ) ?? pages[0];
  if (!page) throw new Error('no page found over CDP');

  // A missing control fails fast (and the scenario is skipped) instead of after 30 s.
  page.setDefaultTimeout(5000);
  const log = [];
  page.on('console', (m) => log.push(`[console.${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => log.push(`[pageerror] ${e.message}`));
  mkdirSync(outDir, { recursive: true });

  const size = option('size')?.split('x').map(Number);
  // The app's own address, without any dev-mock flags.
  const home = new URL(page.url());
  home.search = '';
  home.hash = '';
  for (const { prefix, run, mocks } of runs) {
    log.length = 0;
    const target = new URL(home);
    if (mocks) target.searchParams.set('devMocks', mocks);
    if (page.url() !== target.href) await page.goto(target.href, { waitUntil: 'load' });
    else if (reload || run) await page.reload({ waitUntil: 'load' });
    // CSP violations are also reported as DOM events; collect them in the page.
    await page.evaluate(() => {
      window.__dardanusCsp = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        window.__dardanusCsp.push(`${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'}`),
      );
    });
    if (size?.length === 2) await emulateSize(page, size[0], size[1]);
    await page.waitForTimeout(waitMs);
    if (run) {
      // A scenario that does not apply to the data shown (e.g. warnings when there are
      // none) is reported and skipped; the others still run.
      const failed = await run(page).then(
        () => null,
        (e) => String(e?.message ?? e).split('\n')[0],
      );
      if (failed) {
        console.log(`ui-snapshot: ${prefix.slice(0, -1)} skipped: ${failed}`);
        await page.keyboard.press('Escape').catch(() => {});
        continue;
      }
    }
    for (const action of actions) {
      if (action.kind === 'click') await page.click(action.value, { timeout: 5000 });
      if (action.kind === 'hover') await page.hover(action.value, { timeout: 5000 });
      if (action.kind === 'press') await page.keyboard.press(action.value);
      if (action.kind === 'type') await page.keyboard.type(action.value);
      if (action.kind === 'select') {
        const [selector, value] = action.value.split('::');
        await page.selectOption(selector, value ?? '', { timeout: 5000 });
      }
      await page.waitForTimeout(300);
    }

    await page.screenshot({ path: join(outDir, `${prefix}screenshot.png`) });
    const text = await page.evaluate(() => document.body.innerText);
    writeFileSync(join(outDir, `${prefix}dom.txt`), `${page.url()}\n\n${text}\n`);
    const aria = await page.locator('body').ariaSnapshot();
    writeFileSync(join(outDir, `${prefix}aria.txt`), `${aria}\n`);
    const csp = await page.evaluate(() => window.__dardanusCsp ?? []);
    const lines = [...log, ...csp.map((c) => `[csp] ${c}`)];
    writeFileSync(
      join(outDir, `${prefix}console.txt`),
      lines.length ? `${lines.join('\n')}\n` : '(no messages)\n',
    );
    console.log(`ui-snapshot: target/ui/${prefix}screenshot.png (${lines.length} console/CSP message(s))`);

    // Leave the shared state as found: the theme is saved, the viewport is emulated.
    if (run && (prefix.startsWith('light') || prefix.startsWith('term-light'))) {
      await page.keyboard.press('Escape');
      await setTheme(page, 'black');
    }
    await resetViewport();
  }
  // Back to the real app (no dev mocks) when done.
  if (page.url() !== home.href) await page.goto(home.href, { waitUntil: 'load' });
} finally {
  // Disconnects without closing the app's webview.
  await browser.close();
}
