// DEV ONLY. The browser pane in the dev mocks: an engine in memory
// behind its own port (`useBrowserPort`). A page is a plain box put over the app at the pane's place,
// above everything, as the real engine's window is: what the UI draws under it is covered, so the
// freeze and the holes (a clip path) are seen. Nothing is fetched and no page runs. In the reference's
// world (`ref`) the pages are those of the pictures: the Sessions page of atlas on localhost:5173, an
// issue of tracker.example.org, the benchmark report of atlas, and localhost:3000, which does not answer.
//
// Flags: `browser` (a page open as Private), `browser-ask` (a page asks for the camera),
// `browser-dialog` (a page's prompt), `browser-confirm` (a page's question), `browser-leave` (a page asks
// before it is left), `browser-save` (a download asks), `browser-runs` (a download that can run a
// program asks), `browser-download` (one download is saved, one is done, one failed), `browser-file`
// (an HTML file, offline), `browser-web` (with web access), `browser-error` (a page that did not load),
// `browser-guard` (the start guard refuses), `browser-two` (a second tab as a profile), `browser-search`
// (words wait for a search engine), `browser-none` (the profiles are not known), `browser-first` (the
// first profile alone), `browser-stale` (open pages keep an old setting), `browser-slow` (the profiles
// are read for a while, and clearing takes its time), `browser-refuse` (no choice can be stored, no site
// answer read), `browser-unread` (the status cannot be read), `browser-silent` (no site answers),
// `browser-flat` (an engine without holes: a picture under menus too), `browser-system-fails` (the
// link dialog's system browser cannot be started), `browser-held` (another program holds a file of a
// profile whose data goes).

import {
  identityKey,
  inputKind,
  isBlank,
  PRIVATE,
  ZOOM_STEPS,
  type EngineEvent,
  type Identity,
  type SearchEngine,
  type TabInfo,
} from '$lib/browser/model';
import {
  useBrowserPort,
  type BrowserPort,
  type BrowserProfile,
  type BrowserResult,
  type BrowserSettings,
  type PaneHole,
  type PaneRect,
  type SiteRule,
} from '$lib/browser/port';
import { checkedSign } from '@monolith/design-system/identity';
import { targetId } from '$lib/layout/strip';
import { browser, layout } from '$lib/stores';
import { ATLAS, BILLING } from './reference';
import { later, okData, type MockArea } from './registry';
import type { MockWorld } from './world';

const ok = <T>(data: T): BrowserResult<T> => ({ status: 'ok', data });
const refuse = (code: string, message: string): BrowserResult<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});
/** Another program holds a file of the folder whose data went. */
const held = () => refuse('browserNotCleared', 'a file of the folder is in use');

/** The profiles of the pictures. */
const PROFILES: readonly BrowserProfile[] = [
  {
    id: 'b1',
    label: 'Personal',
    color: '#8457c9',
    glyph: 'initial',
    emoji: null,
    letters: null,
    keepData: true,
  },
  {
    id: 'b2',
    label: 'Work',
    color: '#2f6fd0',
    glyph: 'initial',
    emoji: null,
    letters: null,
    keepData: false,
  },
  {
    id: 'b3',
    label: 'Open source',
    color: '#12877d',
    glyph: 'initial',
    emoji: null,
    letters: null,
    keepData: false,
  },
];
/** The list of an app that starts for the first time. */
const FIRST: readonly BrowserProfile[] = [
  {
    id: 'b0',
    label: 'Default',
    color: '#8457c9',
    glyph: 'initial',
    emoji: null,
    letters: null,
    keepData: false,
  },
];
const PERSONAL: Identity = { kind: 'profile', id: 'b1' };
const WORK: Identity = { kind: 'profile', id: 'b2' };
/** Controls, line breaks and what turns the text around: no name holds them. */
const HIDDEN = /[\p{Cc}\u{61c}\u{200e}\u{200f}\u{2028}-\u{202e}\u{2066}-\u{2069}]/u;
/** What is not seen and takes no room. */
const IGNORED = /\p{Default_Ignorable_Code_Point}/gu;
/** Combining marks of no script: they show only on the letter before them. */
const MARKS: readonly (readonly [number, number])[] = [
  [0x300, 0x36f],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x20d0, 0x20ff],
  [0xfe20, 0xfe2f],
];
/** A character that is seen on its own: no blank, nothing ignorable, no mark on nothing. */
function seenAlone(c: string): boolean {
  const at = c.codePointAt(0) ?? 0;
  return (
    !/[\s\u{2800}\p{Default_Ignorable_Code_Point}]/u.test(c) &&
    !MARKS.some(([from, to]) => at >= from && at <= to)
  );
}
const SEARCHES: Readonly<Record<SearchEngine, string | null>> = {
  ask: null,
  duckduckgo: 'https://duckduckgo.com/?q=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
};

/** What a mock page is made of, as the pictures draw it. */
type Block =
  | { h: string }
  | { small: string }
  | { p: string }
  | { quote: string }
  | { rows: readonly (readonly [string, 'running' | 'done' | 'waiting', string])[] }
  | { bars: readonly number[] };

interface Site {
  title: string;
  /** The bar at the top: the brand, the links (the first is the page's), dark (deep) or light. */
  nav?: { brand: string; links: readonly string[]; deep?: boolean };
  blocks: readonly Block[];
}

const SESSIONS: Site = {
  title: 'Sessions',
  nav: { brand: 'Atlas', links: ['Sessions', 'Runners', 'Settings'] },
  blocks: [
    { h: 'Sessions' },
    {
      rows: [
        ['Map the session runtime', 'running', '2:14'],
        ['Clamp terminal resize', 'done', '12:40'],
        ['Review hook responses', 'waiting', '4:02'],
        ['Port the tray menu', 'running', '1:15'],
        ['Nightly audit', 'done', '14:02'],
      ],
    },
  ],
};

const SITES: Readonly<Record<string, Site>> = {
  'localhost:3000': {
    title: 'Issue tracker',
    blocks: [
      { h: 'Open issues' },
      { p: '#214 Freeze-frame flickers on resize' },
      { p: '#209 Keep the zoom per site' },
      { p: '#198 Docs' },
    ],
  },
  // The page of the approved pictures.
  'localhost:5173': SESSIONS,
  'tracker.example.org': {
    title: 'Issue 214',
    nav: { brand: 'Tracker', links: ['Issues', 'Boards'], deep: true },
    blocks: [
      { small: 'atlas / 214' },
      { h: 'Terminal freezes above 1000 columns' },
      {
        p: 'The frame is never redrawn after a resize. Steps: open a wide window, start a session, drag the edge.',
      },
      { quote: 'Same here on 2.1.330, fixed after clamping.' },
    ],
  },
  'docs.example.org': {
    title: 'Conpty notes – Docs',
    blocks: [
      { h: 'Conpty notes' },
      { p: 'A pseudo console is a pair of pipes and a size.' },
      { p: 'Resizing is a message.' },
    ],
  },
  file: {
    title: 'Benchmark report',
    blocks: [
      { h: 'Benchmark report' },
      { bars: [96, 92, 84, 73, 61, 50, 41, 33, 30, 33, 40, 50, 61, 73, 84, 92, 96, 95, 88, 77] },
      { p: 'Replay after re-attach, milliseconds per 1 MB of output.' },
    ],
  },
};

/** The words of a page, where Find looks. */
function textsOf(site: Site): string[] {
  const out = [...(site.nav ? [site.nav.brand, ...site.nav.links] : [])];
  for (const b of site.blocks) {
    if ('rows' in b) for (const row of b.rows) out.push(...row);
    else if (!('bars' in b)) out.push(Object.values(b)[0] as string);
  }
  return out;
}

const PAGE_FONT = '400 15px/1.55 "Segoe UI", Arial, sans-serif';

function mockPort(world: MockWorld): BrowserPort {
  const flags = world.flags;
  const ref = flags.has('ref');
  let next = 1;
  let listener: ((events: EngineEvent[], dropped: number) => void) | null = null;
  const tabs = new Map<number, TabInfo>();
  const emit = (...events: EngineEvent[]) => later(30, () => listener?.(events, 0));
  let settings: BrowserSettings = { smartScreen: false, componentUpdates: true, search: 'ask' };
  /** How often the status was read. */
  let read = 0;
  let profiles = flags.has('browser-none') ? null : flags.has('browser-first') ? FIRST : PROFILES;
  const choices = new Map<string, string>();
  let changed: () => void = () => {};
  const told = () => later(30, () => changed());
  let made = 0;
  const slow = () => new Promise<void>((done) => later(flags.has('browser-slow') ? 4000 : 0, done));
  const full = () => refuse('browserFailed', 'the choice cannot be stored');
  // The reference's Settings › Browser: two sites allowed by one profile (not Work, whose pages the
  // pictures of the pane show).
  const answers = new Map<string, SiteRule[]>(
    ref
      ? [
          [
            identityKey(PERSONAL),
            [
              { origin: 'http://localhost:5173', feature: 'camera', allow: true },
              { origin: 'https://tracker.example.org', feature: 'clipboardRead', allow: true },
            ],
          ],
        ]
      : [
          [
            identityKey(WORK),
            [
              { origin: 'https://meet.example.org', feature: 'camera', allow: true },
              { origin: 'https://maps.example.org', feature: 'location', allow: false },
            ],
          ],
        ],
  );
  /** What is wrong with a name, as the core says it (monolith-core `check_label`, `same_label`). */
  function badLabel(label: string, but?: string): BrowserResult<never> | null {
    const name = label.trim();
    if (!name || [...name].length > 40) return refuse('profileLabel', 'a name has 1 to 40 characters');
    if (HIDDEN.test(name) || ![...name].some(seenAlone))
      return refuse('profileLabelHidden', 'a name cannot hold hidden characters');
    const seen = (text: string) =>
      text.replace(IGNORED, '').trim().replace(/\s+/gu, ' ').toUpperCase().toLowerCase();
    const same = (p: BrowserProfile) => p.id !== but && seen(p.label) === seen(name);
    return profiles?.some(same) ? refuse('profileLabelTaken', 'another profile has this name') : null;
  }

  /** What is looked for in a tab, and which of the matches is marked. */
  const finds = new Map<number, { text: string; active: number }>();
  /** How large a site is shown, per identity. */
  const zooms = new Map<string, number>();

  // The page's window: over everything, as the real one is.
  const view = document.createElement('div');
  view.dataset.mockPage = '';
  Object.assign(view.style, {
    position: 'fixed',
    display: 'none',
    zIndex: '2147483000',
    background: '#fff',
    color: '#1b1f24',
    font: PAGE_FONT,
    overflow: 'hidden',
  });
  document.body.append(view);
  /** The tab that is on screen. */
  let shown: number | null = null;

  function draw(info: TabInfo): void {
    const site = siteFor(info);
    // Nothing shows before something has arrived, as in the engine.
    view.style.display = info.ready ? 'block' : 'none';
    const find = finds.get(info.id);
    let match = 0;
    /** Text, with what is looked for marked. */
    const text = (words: string): (string | Node)[] =>
      pieces(words, find?.text ?? '').map((s, n) => {
        if (n % 2 === 0) return s;
        const at = document.createElement('mark');
        at.textContent = s;
        match += 1;
        at.style.background = match === find?.active ? '#ff9632' : '#ffff00';
        return at;
      });
    const el = (tag: string, css: string, ...kids: (string | Node)[]) => {
      const e = document.createElement(tag);
      e.style.cssText = css;
      e.append(...kids);
      return e;
    };
    const page = el('div', `zoom: ${info.zoom}%`);
    if (site.nav) {
      const { deep } = site.nav;
      const nav = el(
        'div',
        `display:flex;align-items:center;gap:22px;height:56px;padding:0 32px;color:${deep ? '#b9c7d9' : '#5a6470'};${deep ? 'background:#22344d' : 'border-bottom:1px solid #e3e6ea'}`,
        el(
          'b',
          `color:${deep ? '#fff' : '#1b1f24'};font-size:17px;margin-right:12px`,
          ...text(site.nav.brand),
        ),
        ...site.nav.links.map((link, i) =>
          el('span', i === 0 ? `color:${deep ? '#fff' : '#1b1f24'};font-weight:600` : '', ...text(link)),
        ),
      );
      if (!deep)
        nav.append(el('i', 'margin-left:auto;width:28px;height:28px;border-radius:50%;background:#cfd6de'));
      page.append(nav);
    }
    const body = el('div', 'padding:30px 32px;max-width:860px');
    for (const b of site.blocks) {
      if ('h' in b)
        body.append(el('h2', 'margin:0 0 18px;font-size:26px;line-height:1.2;font-weight:600', ...text(b.h)));
      // Inline, as drawn: its line is as high as the page's own.
      else if ('small' in b) body.append(el('small', 'color:#5a6470;font-size:13px', ...text(b.small)));
      else if ('p' in b) body.append(el('p', 'margin:0 0 12px;max-width:62ch', ...text(b.p)));
      else if ('quote' in b)
        body.append(
          el(
            'p',
            'margin:0 0 12px;border-left:3px solid #cfd6de;padding-left:14px;color:#454e59',
            ...text(b.quote),
          ),
        );
      else if ('rows' in b) {
        const pill = {
          running: 'background:#e2f3e9;color:#17663a',
          waiting: 'background:#fdf0d3;color:#7a4f00',
          done: 'background:#eef1f4;color:#454e59',
        };
        const cell = 'padding:12px 0;border-bottom:1px solid #e3e6ea';
        const table = el('table', 'width:100%;border-collapse:collapse');
        for (const [name, state, time] of b.rows)
          table.append(
            el(
              'tr',
              '',
              el('td', cell, ...text(name)),
              el(
                'td',
                cell,
                el(
                  'em',
                  `font-style:normal;font-size:13px;padding:2px 10px;border-radius:12px;${pill[state]}`,
                  ...text(state),
                ),
              ),
              el('td', `${cell};text-align:right;color:#5a6470`, ...text(time)),
            ),
          );
        body.append(table);
      } else {
        const chart = el(
          'div',
          'display:flex;align-items:flex-end;gap:6px;height:220px;max-width:640px;margin-bottom:16px',
        );
        // A hundred is 210 of the chart's 220 px, as drawn.
        for (const h of b.bars)
          chart.append(el('span', `flex:0 0 26px;height:${h * 2.1}px;background:#2f7a55`));
        body.append(chart);
      }
    }
    page.append(body);
    view.replaceChildren(page);
  }
  /** The text, cut at the matches: every second piece is one. */
  function pieces(line: string, text: string): string[] {
    if (!text) return [line];
    const out: string[] = [];
    let rest = line;
    for (;;) {
      const at = rest.toLowerCase().indexOf(text.toLowerCase());
      if (at < 0) return [...out, rest];
      out.push(rest.slice(0, at), rest.slice(at, at + text.length));
      rest = rest.slice(at + text.length);
    }
  }
  function matches(info: TabInfo): number {
    const text = finds.get(info.id)?.text ?? '';
    return textsOf(siteFor(info)).reduce((n, line) => n + (pieces(line, text).length - 1) / 2, 0);
  }
  const zoomKey = (info: Pick<TabInfo, 'identity' | 'url' | 'local'>) =>
    `${identityKey(info.identity)} ${info.local ? 'file' : new URL(info.url).host}`;
  function siteFor(info: Pick<TabInfo, 'local' | 'url'>): Site {
    if (info.local) return SITES.file as Site;
    let host = '';
    try {
      host = new URL(info.url).host;
    } catch {
      // Not an address: the fallback below.
    }
    return SITES[host] ?? { title: host, blocks: [{ h: host }] };
  }

  /** What was typed as the core reads it, or the code it is refused with. */
  function typed(text: string): { url: string } | { code: string } {
    const kind = inputKind(text);
    const search = SEARCHES[settings.search];
    if (kind === 'search' && search) return { url: search + encodeURIComponent(text.trim()) };
    if (kind !== 'address') return { code: 'blockedInvalid' };
    if (/claude|openai/u.test(text)) return { code: 'blockedVendor' };
    if (/^(?:[a-z]+:\/\/|about:)/u.test(text)) return { url: text };
    // As the pictures have them: the Sessions page and the issue at their own paths.
    const host = text.trim().replace(/\/$/u, '');
    if (host === 'localhost:5173') return { url: 'http://localhost:5173/sessions' };
    return { url: `http://${host}/` };
  }

  /** A tab is elsewhere, or otherwise: said, and drawn when it is on screen. */
  function change(id: number, more: Partial<TabInfo>): TabInfo | null {
    const before = tabs.get(id);
    if (!before) return null;
    const info = { ...before, ...more };
    tabs.set(id, info);
    if (shown === id) draw(info);
    listener?.([{ kind: 'tab', tab: info }], 0);
    return info;
  }

  /** It loads `url`, and is there when the site has answered. */
  function load(id: number, url: string, more: Partial<TabInfo> = {}): void {
    later(30, () => change(id, { loading: true, error: null }));
    if (flags.has('browser-silent') && !tabs.get(id)?.local) return;
    later(60, () => {
      const local = tabs.get(id)?.local === true;
      const host = isBlank(url) ? '' : new URL(url).host;
      // In the reference's world localhost:3000 does not answer.
      const failed = !local && ((flags.has('browser-error') && !ref) || (ref && host === 'localhost:3000'));
      const { title } = siteFor({ local, url });
      const error = failed ? (ref ? ('refused' as const) : ('notFound' as const)) : null;
      const identity = tabs.get(id)?.identity ?? PRIVATE;
      const zoom = isBlank(url) ? 100 : (zooms.get(zoomKey({ identity, url, local })) ?? 100);
      finds.delete(id);
      const at = change(id, {
        url: host === 'tracker.example.org' ? 'https://tracker.example.org/issues/214' : url,
        title: failed ? '' : title,
        loading: false,
        error,
        zoom,
        ready: true,
        document: (tabs.get(id)?.document ?? 0) + 1,
        ...more,
        // Nothing to go back to from a page that never came.
        ...(failed ? { canGoBack: false } : {}),
      });
      if (at && !failed) ask(at);
    });
  }

  function open(identity: Identity, url: string, more: Partial<TabInfo> = {}): TabInfo {
    // A tab starts blank, as the engine's do.
    const info: TabInfo = {
      id: next++,
      identity,
      opener: null,
      local: false,
      web: [],
      url: 'about:blank',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      crashed: false,
      zoom: 100,
      ready: false,
      document: 0,
      ...more,
    };
    tabs.set(info.id, info);
    load(info.id, url, isBlank(url) ? {} : { canGoBack: ref });
    return info;
  }

  /** The identity's pages close. */
  function end(key: string): void {
    for (const info of [...tabs.values()]) {
      if (identityKey(info.identity) !== key) continue;
      tabs.delete(info.id);
      emit({ kind: 'closed', tab: info.id, reason: 'host' });
    }
  }

  /** What the page asks, and is refused, by flag. */
  function ask(info: TabInfo): void {
    const host = new URL(info.url).host;
    if (info.local && !info.web.includes('cdn.example.org')) {
      for (const name of ['cdn.example.org', 'fonts.example.org'])
        emit({ kind: 'refused', tab: info.id, what: 'request', reason: 'offline', host: name });
    }
    if (host === 'tracker.example.org')
      emit(
        { kind: 'refused', tab: info.id, what: 'notification', reason: null, host },
        { kind: 'refused', tab: info.id, what: 'newWindow', reason: 'newWindow', host },
      );
    if (info.local) return;
    const origin = new URL(info.url).origin;
    if (flags.has('browser-ask'))
      emit({
        kind: 'prompt',
        prompt: { id: 900, tab: info.id, ask: { kind: 'feature', feature: 'camera', origin } },
      });
    const dialog = (id: number, kind: 'prompt' | 'confirm' | 'beforeUnload', message: string, text = '') =>
      emit({
        kind: 'prompt',
        prompt: {
          id,
          tab: info.id,
          ask: { kind: 'dialog', dialog: kind, message, defaultText: text, host: new URL(info.url).host },
        },
      });
    if (flags.has('browser-dialog')) dialog(901, 'prompt', 'Name of the new label:', 'conpty');
    if (flags.has('browser-confirm')) dialog(905, 'confirm', 'Delete the session?');
    if (flags.has('browser-leave')) dialog(906, 'beforeUnload', '');
    const download = (id: number, fileName: string, size: number, runs: boolean) =>
      emit({
        kind: 'prompt',
        prompt: { id, tab: info.id, ask: { kind: 'download', fileName, host, size, runs } },
      });
    if (flags.has('browser-save')) download(907, 'trace.zip', 2_516_582, false);
    if (flags.has('browser-runs')) download(904, 'setup.exe', 18_874_368, true);
    if (flags.has('browser-download'))
      emit(
        {
          kind: 'download',
          download: {
            id: 908,
            tab: info.id,
            fileName: 'report.pdf',
            received: 0,
            total: 88_000,
            state: 'failed',
          },
        },
        {
          kind: 'download',
          download: {
            id: 903,
            tab: info.id,
            fileName: 'notes.zip',
            received: 88_000,
            total: 88_000,
            state: 'done',
          },
        },
        {
          kind: 'download',
          download: {
            id: 902,
            tab: info.id,
            fileName: 'trace.zip',
            received: 1_258_291,
            total: 2_516_582,
            state: 'running',
          },
        },
      );
  }

  return {
    available: true,
    status: async () => {
      if (read++ === 0) await slow();
      if (flags.has('browser-unread')) return refuse('browserFailed', 'the status cannot be read');
      return ok({
        capabilities: {
          tabs: !flags.has('browser-off'),
          identities: true,
          inPrivate: true,
          localPages: true,
          capture: true,
          endsWithApp: true,
          prompts: true,
          downloads: true,
          localWeb: true,
          devTools: true,
          smartScreen: true,
          runtimeServices: true,
          find: true,
          zoom: true,
          cutouts: !flags.has('browser-flat'),
          contextMenu: true,
          localServers: true,
          trustedInput: false,
          axTree: false,
          networkLog: false,
          responseBodies: false,
          isolatedWorld: false,
        },
        refusals: flags.has('browser-guard')
          ? [
              'the environment variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS is set',
              'the switch --remote-debugging-port is in the engine’s arguments',
            ]
          : [],
        profiles: profiles && [...profiles],
        tabs: [...tabs.values()],
        prompts: [],
        downloads: [],
        downloadsFolder: 'C:\\Users\\<user>\\Downloads',
        settings,
        stale: flags.has('browser-stale'),
        managed: { blockExternal: false, externalToolsOff: false },
        managedUnknown: false,
      });
    },
    open: async (identity, address) => {
      if (flags.has('browser-guard'))
        return refuse(
          'browserGuard',
          'the environment variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS is set; the switch --remote-debugging-port is in the engine’s arguments',
        );
      // As the core: only Private and a listed profile open.
      if (identity.kind === 'profile' && !profiles?.some((p) => p.id === identity.id))
        return profiles
          ? refuse('profileGone', 'there is no such browser profile')
          : refuse('browserFailed', 'the database is not open');
      const to = typed(address ?? 'about:blank');
      return 'url' in to ? ok(open(identity, to.url)) : refuse(to.code, 'the address is blocked');
    },
    openFile: async () =>
      ok(
        open({ kind: 'localPages' }, 'https://0123456789abcdef0123456789abcdef.monolith.test/report.html', {
          local: true,
        }),
      ),
    close: async (tab) => {
      tabs.delete(tab);
      emit({ kind: 'closed', tab, reason: 'host' });
      return ok(null);
    },
    navigate: async (tab, address) => {
      const info = tabs.get(tab);
      if (!info) return refuse('noTab', 'there is no such tab');
      const to = typed(address);
      if ('code' in to) return refuse(to.code, 'the address is blocked');
      load(tab, to.url, { canGoBack: info.url !== 'about:blank' });
      return ok(null);
    },
    history: async (tab, action) => {
      if (action === 'stop') later(30, () => change(tab, { loading: false }));
      return ok(null);
    },
    place: async (rect, active, holes) => {
      const info = active === null ? undefined : tabs.get(active);
      shown = rect && info ? info.id : null;
      view.style.display = 'none';
      // As a region of a window: in a hole, what is below is seen and gets the mouse.
      view.style.clipPath = rect && holes.length > 0 ? clip(rect, holes) : '';
      if (rect && info) {
        draw(info);
        view.style.left = `${rect.x}px`;
        view.style.top = `${rect.y}px`;
        view.style.width = `${rect.width}px`;
        view.style.height = `${rect.height}px`;
      }
      return ok(null);
    },
    focus: async () => ok(null),
    setChords: async () => ok(null),
    setTheme: async (scheme) => {
      view.style.colorScheme = scheme === 'auto' ? 'light dark' : scheme;
      return ok(null);
    },
    check: async (address) =>
      /claude|openai/u.test(address) ? refuse('blockedVendor', 'the address is blocked') : ok(null),
    find: async (tab, request) => {
      const info = tabs.get(tab);
      if (!info) return refuse('noTab', 'there is no such tab');
      if (request.kind === 'stop') finds.delete(tab);
      else if (request.kind === 'start') finds.set(tab, { text: request.text, active: 1 });
      const find = finds.get(tab);
      const count = matches(info);
      if (find) {
        const step = request.kind === 'next' ? 1 : request.kind === 'previous' ? -1 : 0;
        find.active = count === 0 ? 0 : ((find.active - 1 + step + count) % count) + 1;
      }
      if (shown === tab) draw(info);
      emit({ kind: 'find', tab, text: find?.text ?? '', active: find?.active ?? 0, count });
      return ok(null);
    },
    zoom: async (tab, percent) => {
      const info = tabs.get(tab);
      if (!info) return refuse('noTab', 'there is no such tab');
      const at = Math.min(Math.max(percent, ZOOM_STEPS[0]), ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? 500);
      if (!isBlank(info.url)) zooms.set(zoomKey(info), at);
      for (const other of [...tabs.values()])
        if (!isBlank(other.url) && zoomKey(other) === zoomKey(info)) change(other.id, { zoom: at });
      return ok(at);
    },
    localServers: async (project) => {
      // The pictures have atlas's and billing-api's.
      const servers = ref
        ? [
            { port: 5173, project: ATLAS },
            { port: 8080, project: BILLING },
          ]
        : world.projects.slice(0, 2).map((p, i) => ({ port: [5173, 3000][i] ?? 80, project: p.id }));
      return ok(servers.sort((a, b) => Number(b.project === project) - Number(a.project === project)));
    },
    answer: async (tab, prompt) => {
      emit({ kind: 'promptGone', tab, prompt });
      return ok(null);
    },
    capture: async (tab) => {
      const info = tabs.get(tab);
      const canvas = document.createElement('canvas');
      const [width, height] = [Number.parseFloat(view.style.width), Number.parseFloat(view.style.height)];
      canvas.width = Math.max(2, Math.round(width || 2));
      canvas.height = Math.max(2, Math.round(height || 2));
      const g = canvas.getContext('2d');
      if (g && info) {
        const site = siteFor(info);
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        let y = 0;
        if (site.nav) {
          g.fillStyle = site.nav.deep ? '#22344d' : '#e3e6ea';
          g.fillRect(0, site.nav.deep ? 0 : 55, canvas.width, site.nav.deep ? 56 : 1);
          g.fillStyle = site.nav.deep ? '#fff' : '#1b1f24';
          g.font = 'bold 17px "Segoe UI", Arial, sans-serif';
          g.fillText(site.nav.brand, 32, 34);
          y = 56;
        }
        g.fillStyle = '#1b1f24';
        textsOf(site)
          .slice(site.nav ? site.nav.links.length + 1 : 0)
          .forEach((line, i) => {
            g.font =
              i === 0 ? '600 26px "Segoe UI", Arial, sans-serif' : '15px "Segoe UI", Arial, sans-serif';
            g.fillText(line, 32, y + (i === 0 ? 62 : 70 + i * 30));
          });
      }
      return ok(canvas.toDataURL('image/png'));
    },
    suspend: async () => ok(null),
    devTools: async () => ok(null),
    cancelDownload: async (id) => {
      emit({
        kind: 'download',
        download: { id, tab: 1, fileName: 'trace.zip', received: 0, total: null, state: 'failed' },
      });
      return ok(null);
    },
    showDownload: async () => ok(null),
    localWeb: async (tab, hosts) => {
      const old = tabs.get(tab);
      if (!old) return refuse('noTab', 'there is no such tab');
      tabs.delete(tab);
      const identity: Identity = hosts.length ? { kind: 'localWeb', id: 1 } : { kind: 'localPages' };
      return ok(open(identity, old.url, { local: true, web: hosts }));
    },
    setSettings: async (value) => {
      if (flags.has('browser-refuse')) return full();
      settings = value;
      return ok(null);
    },
    sites: async (identity) =>
      flags.has('browser-refuse') ? full() : ok(answers.get(identityKey(identity)) ?? []),
    forgetSite: async (identity, origin, feature) => {
      const list = answers.get(identityKey(identity)) ?? [];
      answers.set(
        identityKey(identity),
        list.filter((r) => r.origin !== origin || r.feature !== feature),
      );
      return ok(null);
    },
    clearData: async (identity) => {
      const key = identityKey(identity);
      end(key);
      await slow();
      answers.delete(key);
      return flags.has('browser-held') ? held() : ok(null);
    },
    createProfile: async (label, color, sign) => {
      if (!profiles || flags.has('browser-refuse')) return full();
      const bad = badLabel(label);
      if (bad) return bad;
      const kept = checkedSign(sign.glyph, sign.emoji, sign.letters);
      if (!kept) return refuse('invalidValue', 'no sign of a browser profile');
      made += 1;
      const profile = { id: `new${made}`, label: label.trim(), color, ...kept, keepData: false };
      profiles = [...profiles, profile];
      told();
      return ok(profile);
    },
    updateProfile: async (id, change) => {
      if (!profiles || flags.has('browser-refuse')) return full();
      const before = profiles.find((p) => p.id === id);
      if (!before) return refuse('profileGone', 'there is no such browser profile');
      const bad = change.label == null ? null : badLabel(change.label, id);
      if (bad) return bad;
      const sign = change.glyph == null ? before : checkedSign(change.glyph, change.emoji, change.letters);
      if (!sign) return refuse('invalidValue', 'no sign of a browser profile');
      const after = {
        ...before,
        label: change.label?.trim() ?? before.label,
        color: change.color ?? before.color,
        glyph: sign.glyph,
        emoji: sign.emoji,
        letters: sign.letters,
        keepData: change.keepData ?? before.keepData,
      };
      profiles = profiles.map((p) => (p.id === id ? after : p));
      told();
      return ok(null);
    },
    reorderProfiles: async (ids) => {
      if (!profiles || flags.has('browser-refuse')) return full();
      const place = (p: BrowserProfile) => (ids.includes(p.id) ? ids.indexOf(p.id) : ids.length);
      profiles = [...profiles].sort((a, b) => place(a) - place(b));
      told();
      return ok(null);
    },
    removeProfile: async (id) => {
      if (!profiles || flags.has('browser-refuse')) return full();
      if (profiles.length < 2) return refuse('profileLast', 'the last browser profile stays');
      profiles = profiles.filter((p) => p.id !== id);
      for (const [project, profile] of [...choices]) if (profile === id) choices.delete(project);
      told();
      end(`profile:${id}`);
      await slow();
      answers.delete(`profile:${id}`);
      // Gone from the list all the same: what is left goes when the app starts again.
      return flags.has('browser-held') ? held() : ok(null);
    },
    projectProfiles: async () => ok([...choices].map(([project, profile]) => ({ project, profile }))),
    setProjectProfile: async (project, profile) => {
      if (!profiles || flags.has('browser-refuse')) return full();
      if (profile === null) choices.delete(project);
      else choices.set(project, profile);
      told();
      return ok(null);
    },
    listenProfiles: (on) => {
      changed = on;
      return () => (changed = () => {});
    },
    listen: (on) => {
      listener = on;
      return () => (listener = null);
    },
  };
}

/** The shape of a box without its holes, in its own coordinates. */
function clip(rect: PaneRect, holes: readonly PaneHole[]): string {
  const n = (value: number | null) => value ?? 0;
  const box = (x: number, y: number, w: number, h: number, r: number) =>
    `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}` +
    `h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
  const cut = holes.map((h) =>
    box(n(h.x) - n(rect.x), n(h.y) - n(rect.y), n(h.width), n(h.height), n(h.radius)),
  );
  return `path(evenodd, "${box(0, 0, n(rect.width), n(rect.height), 0)}${cut.join('')}")`;
}

/** Flags that open a page of their own on localhost:3000 (outside the reference's world). */
const PAGES = [
  'browser',
  'browser-ask',
  'browser-dialog',
  'browser-confirm',
  'browser-leave',
  'browser-save',
  'browser-runs',
  'browser-download',
  'browser-error',
  'browser-guard',
];

export const browserMocks: MockArea = {
  flags: {
    browser: 'a browser tab with a page on localhost',
    'browser-search': 'words in the address bar wait for a search engine',
    'browser-ask': 'a page asks for the camera',
    'browser-dialog': "a page's own prompt",
    'browser-confirm': "a page's own question",
    'browser-leave': 'a page asks before it is left',
    'browser-save': 'a download asks',
    'browser-runs': 'a download that can run a program asks',
    'browser-download': 'downloads: one is saved, one is done, one failed',
    'browser-none': 'the profiles are not known: only Private',
    'browser-first': 'the first profile alone',
    'browser-stale': 'open pages keep a setting that was changed',
    'browser-slow': 'the profiles are read for a while; clearing takes its time',
    'browser-refuse': 'no choice can be stored, no site answer read',
    'browser-unread': 'the status cannot be read',
    'browser-silent': 'no site answers',
    'browser-file': 'an HTML file of the project, offline',
    'browser-web': 'an HTML file with web access',
    'browser-error': 'a page that did not load',
    'browser-guard': 'the start guard refuses',
    'browser-two': 'a second browser tab as a profile',
    'browser-flat': 'an engine without holes: a picture under menus and popovers too',
    'browser-off': 'the engine cannot show pages here: an HTML file previews without a browser',
    'browser-system-fails': 'the system browser cannot be started for a link',
    'browser-held': 'another program holds a file of a profile whose data goes',
  },
  // The system browser of the link dialog: nothing opens in the mocks, and it may fail as Windows does
  // where no program opens web addresses.
  api: (world) => ({
    openExternalUrl: async () => {
      await new Promise<void>((done) => later(300, done));
      return world.flags.has('browser-system-fails')
        ? {
            status: 'error' as const,
            error: { kind: 'platform' as const, message: 'No application is associated with this address.' },
          }
        : okData(null);
    },
  }),
  init: (world) => {
    // The mocks' own tests have no document.
    if (typeof document === 'undefined') return;
    useBrowserPort(world.paths(mockPort(world)));
    const flags = world.flags;
    // The reference's world opens its pages itself (`tabs:browser=...`).
    if (flags.has('ref')) return;
    later(500, () => {
      if (PAGES.some((f) => flags.has(f))) browser.newTab('localhost:3000', PRIVATE);
      if (flags.has('browser-search')) browser.newTab('svelte runes');
      if (flags.has('browser-two'))
        later(200, () => browser.newTab('https://docs.example.org/conpty?view=all', WORK));
      if (flags.has('browser-file') || flags.has('browser-web')) {
        const project = layout.projectId ?? 'mockp1';
        const target = {
          scope: { kind: 'project' as const, id: project },
          base: 'C:\\src\\monolith',
          path: 'docs/previews/page.html',
        };
        browser.openFile(target, 'page.html');
        if (flags.has('browser-web'))
          later(600, () => void browser.loadFromWeb(targetId('browser', target), ['cdn.example.org']));
      }
    });
  },
};
