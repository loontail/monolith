// DEV ONLY. The browser pane in the dev mocks (W4-08b): an engine in memory behind its own port
// (`useBrowserPort`). A page is a plain box put over the app at the pane's place, above
// everything, as the real engine's window is: what the UI draws under it is covered, so the
// freeze, the holes and the cuts are seen. Nothing is fetched and no page runs.
//
// Flags: `browser` (a page open as Private), `browser-ask` (a page asks for the camera),
// `browser-dialog` (a page's prompt), `browser-download` (a download asks, one is done),
// `browser-file` (an HTML file, offline), `browser-web` (with web access), `browser-error` (a page
// that did not load), `browser-guard` (the start guard refuses), `browser-two` (a second tab as a
// profile), `browser-search` (words wait for a search engine), `browser-none` (the profiles are not
// known), `browser-first` (the first profile alone), `browser-stale` (open pages keep an old
// setting), `browser-slow` (the profiles are read for a while, and clearing takes its time),
// `browser-refuse` (no choice can be stored, no site answer read), `browser-unread` (the status
// cannot be read), `browser-silent` (no site answers).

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
} from '$lib/browser/port';
import { targetId } from '$lib/layout/strip';
import { browser, layout } from '$lib/stores';
import { ATLAS } from './reference';
import { later, type MockArea } from './registry';
import type { MockWorld } from './world';

const ok = <T>(data: T): BrowserResult<T> => ({ status: 'ok', data });
const refuse = (code: string, message: string): BrowserResult<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});

/** The profiles of the pictures. */
const PROFILES: readonly BrowserProfile[] = [
  { id: 'b1', label: 'Personal', color: '#8457c9', keepData: true },
  { id: 'b2', label: 'Work', color: '#2f6fd0', keepData: false },
  { id: 'b3', label: 'Open source', color: '#12877d', keepData: false },
];
/** The list of an app that starts for the first time. */
const FIRST: readonly BrowserProfile[] = [{ id: 'b0', label: 'Default', color: '#8457c9', keepData: false }];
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

interface Site {
  title: string;
  color: string;
  lines: string[];
}
const SITES: Readonly<Record<string, Site>> = {
  'localhost:3000': {
    title: 'Issue tracker',
    color: '#2f6f4f',
    lines: [
      'Open issues',
      '#214 Freeze-frame flickers on resize',
      '#209 Keep the zoom per site',
      '#198 Docs',
    ],
  },
  // The page of the approved picture.
  'localhost:5173': {
    title: 'Sessions',
    color: '#2f6fd0',
    lines: ['Sessions', 'Map the session runtime', 'Clamp terminal resize', 'Port the tray menu'],
  },
  'docs.example.org': {
    title: 'Conpty notes – Docs',
    color: '#2b4a7f',
    lines: ['Conpty notes', 'A pseudo console is a pair of pipes and a size.', 'Resizing is a message.'],
  },
  file: {
    title: 'Benchmark report',
    color: '#6a4a8f',
    lines: ['Benchmark report', 'Frames drawn by a script of the page: 1 204', 'Chart library: not loaded'],
  },
};

function mockPort(world: MockWorld): BrowserPort {
  const flags = world.flags;
  let next = 1;
  let listener: ((events: EngineEvent[], dropped: number) => void) | null = null;
  const tabs = new Map<number, TabInfo>();
  const emit = (...events: EngineEvent[]) => later(30, () => listener?.(events, 0));
  let settings: BrowserSettings = { smartScreen: false, componentUpdates: true, search: 'ask' };
  /** How often the status was read. */
  let read = 0;
  let profiles = flags.has('browser-none') ? null : flags.has('browser-first') ? FIRST : PROFILES;
  // In the reference's world the pages of its project open as Work.
  const choices = new Map<string, string>(flags.has('ref') ? [[ATLAS, 'b2']] : []);
  let changed: () => void = () => {};
  const told = () => later(30, () => changed());
  let made = 0;
  const slow = () => new Promise<void>((done) => later(flags.has('browser-slow') ? 4000 : 0, done));
  const full = () => refuse('browserFailed', 'the choice cannot be stored');
  const answers = new Map<string, { origin: string; feature: 'camera' | 'location'; allow: boolean }[]>([
    [
      identityKey(WORK),
      [
        { origin: 'https://meet.example.org', feature: 'camera', allow: true },
        { origin: 'https://maps.example.org', feature: 'location', allow: false },
      ],
    ],
  ]);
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
    color: '#111',
    font: '14px system-ui',
    overflow: 'hidden',
  });
  document.body.append(view);
  /** The tab that is on screen. */
  let shown: number | null = null;
  function draw(info: TabInfo): string[] {
    const site = siteFor(info);
    // Nothing shows before something has arrived, as in the engine.
    view.style.display = info.ready ? 'block' : 'none';
    view.style.borderTop = `6px solid ${site.color}`;
    const find = finds.get(info.id);
    let match = 0;
    const mark = (text: string) => {
      const at = document.createElement('mark');
      at.textContent = text;
      match += 1;
      at.style.background = match === find?.active ? '#ff9632' : '#ffff00';
      return at;
    };
    const page = document.createElement('div');
    page.style.zoom = `${info.zoom}%`;
    page.append(
      ...site.lines.map((line, i) => {
        const p = document.createElement(i === 0 ? 'h1' : 'p');
        p.append(...pieces(line, find?.text ?? '').map((s, n) => (n % 2 === 1 ? mark(s) : s)));
        p.style.cssText = i === 0 ? 'font-size:22px;margin:24px 32px 12px' : 'margin:8px 32px';
        return p;
      }),
    );
    view.replaceChildren(page);
    return site.lines;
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
    return siteFor(info).lines.reduce((n, line) => n + (pieces(line, text).length - 1) / 2, 0);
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
    return SITES[host] ?? { title: host, color: '#777', lines: [host] };
  }

  /** What was typed as the core reads it, or the code it is refused with. */
  function typed(text: string): { url: string } | { code: string } {
    const kind = inputKind(text);
    const search = SEARCHES[settings.search];
    if (kind === 'search' && search) return { url: search + encodeURIComponent(text.trim()) };
    if (kind !== 'address') return { code: 'blockedInvalid' };
    if (/claude|openai/u.test(text)) return { code: 'blockedVendor' };
    return { url: /^(?:[a-z]+:\/\/|about:)/u.test(text) ? text : `http://${text.trim()}/` };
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
      const failed = flags.has('browser-error') && !tabs.get(id)?.local;
      const local = tabs.get(id)?.local === true;
      const { title } = siteFor({ local, url });
      const error = failed ? ('notFound' as const) : null;
      const identity = tabs.get(id)?.identity ?? PRIVATE;
      const zoom = isBlank(url) ? 100 : (zooms.get(zoomKey({ identity, url, local })) ?? 100);
      finds.delete(id);
      const at = change(id, {
        url,
        title: failed ? '' : title,
        loading: false,
        error,
        zoom,
        ready: true,
        document: (tabs.get(id)?.document ?? 0) + 1,
        ...more,
      });
      if (at) ask(at);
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
    load(info.id, url);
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

  /** What the page asks, by flag. */
  function ask(info: TabInfo): void {
    if (info.local && !info.web.includes('cdn.example.org')) {
      for (const host of ['cdn.example.org', 'fonts.example.org'])
        emit({ kind: 'refused', tab: info.id, what: 'request', reason: 'offline', host });
    }
    if (flags.has('browser-ask') && !info.local)
      emit({
        kind: 'prompt',
        prompt: {
          id: 900,
          tab: info.id,
          ask: { kind: 'feature', feature: 'camera', origin: new URL(info.url).origin },
        },
      });
    if (flags.has('browser-dialog') && !info.local)
      emit({
        kind: 'prompt',
        prompt: {
          id: 901,
          tab: info.id,
          ask: {
            kind: 'dialog',
            dialog: 'prompt',
            message: 'Name of the new label:',
            defaultText: 'conpty',
            host: new URL(info.url).hostname,
          },
        },
      });
    if (flags.has('browser-download') && !info.local)
      emit(
        {
          kind: 'download',
          download: {
            id: 902,
            tab: info.id,
            fileName: 'trace.zip',
            received: 1_800_000,
            total: 4_200_000,
            state: 'running',
          },
        },
        {
          kind: 'download',
          download: {
            id: 903,
            tab: info.id,
            fileName: 'report.pdf',
            received: 88_000,
            total: 88_000,
            state: 'done',
          },
        },
        {
          kind: 'prompt',
          prompt: {
            id: 904,
            tab: info.id,
            ask: {
              kind: 'download',
              fileName: 'setup.exe',
              host: new URL(info.url).hostname,
              size: 12_400_000,
              runs: true,
            },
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
          tabs: true,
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
          cutouts: true,
          contextMenu: true,
          localServers: true,
          trustedInput: false,
          axTree: false,
          networkLog: false,
          responseBodies: false,
          isolatedWorld: false,
        },
        refusals: [],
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
          'the environment variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS is set; MONOLITH_DEV_CDP is on',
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
      const servers = world.projects
        .slice(0, 2)
        .map((p, i) => ({ port: [5173, 3000][i] ?? 80, project: p.id }));
      return ok(servers.sort((a, b) => Number(b.project === project) - Number(a.project === project)));
    },
    answer: async (tab, prompt) => {
      emit({ kind: 'promptGone', tab, prompt });
      return ok(null);
    },
    capture: async (tab) => {
      const info = tabs.get(tab);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, view.clientWidth);
      canvas.height = Math.max(1, view.clientHeight);
      const g = canvas.getContext('2d');
      if (g && info) {
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.fillStyle = siteFor(info).color;
        g.fillRect(0, 0, canvas.width, 6);
        g.fillStyle = '#111';
        siteFor(info).lines.forEach((line, i) => {
          g.font = i === 0 ? 'bold 22px system-ui' : '14px system-ui';
          g.fillText(line, 32, i === 0 ? 48 : 60 + i * 28);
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
      return ok(null);
    },
    createProfile: async (label, color) => {
      if (!profiles || flags.has('browser-refuse')) return full();
      const bad = badLabel(label);
      if (bad) return bad;
      made += 1;
      const profile = { id: `new${made}`, label: label.trim(), color, keepData: false };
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
      const after = {
        ...before,
        label: change.label?.trim() ?? before.label,
        color: change.color ?? before.color,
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
      return ok(null);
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

const PAGES = [
  'browser',
  'browser-ask',
  'browser-dialog',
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
    'browser-download': 'a download asks; one runs and one is done',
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
  },
  init: (world) => {
    // The mocks' own tests have no document.
    if (typeof document === 'undefined') return;
    useBrowserPort(mockPort(world));
    const flags = world.flags;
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
