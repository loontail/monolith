// DEV ONLY. The browser pane in the dev mocks (W4-08b): an engine in memory behind its own port
// (`useBrowserPort`). A page is a plain box put over the app at the pane's place, above
// everything, as the real engine's window is: what the UI draws under it is covered, so the
// freeze and the cuts are seen. Nothing is fetched and no page runs.
//
// Flags: `browser` (SmartScreen answered, a page open), `browser-first` (the first-use question),
// `browser-ask` (a page asks for the camera), `browser-dialog` (a page's prompt), `browser-download`
// (a download asks, one is done), `browser-file` (an HTML file, offline), `browser-web` (with web
// access), `browser-error` (a page that did not load), `browser-guard` (the start guard refuses),
// `browser-two` (a second tab as an account).

import { CLEAN, identityKey, type EngineEvent, type Identity, type TabInfo } from '$lib/browser/model';
import {
  useBrowserPort,
  type BrowserPort,
  type BrowserResult,
  type BrowserSettings,
} from '$lib/browser/port';
import { targetId } from '$lib/layout/strip';
import { browser, layout } from '$lib/stores';
import { later, type MockArea } from './registry';
import type { MockWorld } from './world';

const ok = <T>(data: T): BrowserResult<T> => ({ status: 'ok', data });
const refuse = (code: string, message: string): BrowserResult<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});

/** A 16 px icon, drawn here. */
function icon(color: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(8, 8, 7, 0, 7);
    g.fill();
  }
  return canvas.toDataURL('image/png').split(',')[1] ?? '';
}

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
  let settings: BrowserSettings = {
    smartScreen: false,
    smartScreenAsked: !flags.has('browser-first'),
    doNotTrack: false,
    componentUpdates: true,
    search: '',
    linksInPane: false,
  };
  const prefs = new Map<string, { keepData: boolean; keepAsked: boolean }>();
  const answers = new Map<string, { origin: string; feature: 'camera' | 'location'; allow: boolean }[]>([
    [
      'account:mockwork',
      [
        { origin: 'https://meet.example.org', feature: 'camera', allow: true },
        { origin: 'https://maps.example.org', feature: 'location', allow: false },
      ],
    ],
  ]);
  const identities: Identity[] = [
    { kind: 'account', id: 'mockwork' },
    { kind: 'account', id: 'mockhome' },
    CLEAN,
  ];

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
  function draw(info: TabInfo): string[] {
    const site = siteFor(info);
    view.style.borderTop = `6px solid ${site.color}`;
    view.replaceChildren(
      ...site.lines.map((line, i) => {
        const p = document.createElement(i === 0 ? 'h1' : 'p');
        p.textContent = line;
        p.style.cssText = i === 0 ? 'font-size:22px;margin:24px 32px 12px' : 'margin:8px 32px';
        return p;
      }),
    );
    return site.lines;
  }
  function siteFor(info: TabInfo): Site {
    if (info.local) return SITES.file as Site;
    let host = '';
    try {
      host = new URL(info.url).host;
    } catch {
      // Not an address: the fallback below.
    }
    return SITES[host] ?? { title: host, color: '#777', lines: [host] };
  }

  function open(identity: Identity, url: string, more: Partial<TabInfo> = {}): TabInfo {
    const info: TabInfo = {
      id: next++,
      identity,
      opener: null,
      local: false,
      web: [],
      url,
      title: '',
      loading: true,
      canGoBack: false,
      canGoForward: false,
      error: null,
      crashed: false,
      ...more,
    };
    tabs.set(info.id, info);
    later(60, () => {
      const error = flags.has('browser-error') && !info.local ? ('notFound' as const) : null;
      const loaded = { ...info, title: error ? '' : siteFor(info).title, loading: false, error };
      if (!tabs.has(info.id)) return;
      tabs.set(info.id, loaded);
      listener?.([{ kind: 'tab', tab: loaded }], 0);
      if (!error) listener?.([{ kind: 'icon', tab: info.id, png: icon(siteFor(info).color) }], 0);
      ask(loaded);
    });
    return info;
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
    status: async () =>
      ok({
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
          icons: true,
          devTools: true,
          doNotTrack: true,
          smartScreen: true,
          runtimeServices: true,
          trustedInput: false,
          axTree: false,
          networkLog: false,
          responseBodies: false,
          isolatedWorld: false,
        },
        refusals: [],
        identities: identities.map((identity) => {
          const p = prefs.get(identityKey(identity));
          return {
            identity,
            inPrivate: identity.kind !== 'account',
            keepData: p?.keepData ?? false,
            keepAsked: p?.keepAsked ?? !flags.has('browser-keep'),
            running: [...tabs.values()].some((x) => identityKey(x.identity) === identityKey(identity)),
          };
        }),
        tabs: [...tabs.values()],
        prompts: [],
        downloads: [],
        downloadsFolder: 'C:\\Users\\<user>\\Downloads',
        settings,
        managed: { blockExternal: false, externalToolsOff: false },
        managedUnknown: false,
      }),
    open: async (identity, address) => {
      if (flags.has('browser-guard'))
        return refuse(
          'browserGuard',
          'the environment variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS is set; MONOLITH_DEV_CDP is on',
        );
      const text = address ?? 'about:blank';
      if (/claude|openai/u.test(text)) return refuse('blockedVendor', 'the address is blocked: vendor');
      if (/\s/u.test(text)) return refuse('blockedInvalid', 'the address is blocked: invalid');
      const url = /^[a-z]+:/u.test(text) && !text.startsWith('localhost') ? text : `http://${text}/`;
      return ok(open(identity, url));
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
      if (/claude|openai/u.test(address)) return refuse('blockedVendor', 'the address is blocked: vendor');
      if (!info) return refuse('noTab', 'there is no such tab');
      const url = address.includes('://') ? address : `http://${address}/`;
      const moved = { ...info, url, title: siteFor({ ...info, url }).title, canGoBack: true };
      tabs.set(tab, moved);
      emit({ kind: 'tab', tab: moved });
      return ok(null);
    },
    history: async () => ok(null),
    place: async (rect, active) => {
      const info = active === null ? undefined : tabs.get(active);
      view.style.display = rect && info ? 'block' : 'none';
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
      if (value.search && !/^https:\/\/[^%]+%s/u.test(value.search))
        return refuse('searchAddress', 'not a search address');
      settings = value;
      return ok(null);
    },
    setPrefs: async (identity, value) => {
      prefs.set(identityKey(identity), value);
      return ok(null);
    },
    sites: async (identity) => ok(answers.get(identityKey(identity)) ?? []),
    forgetSite: async (identity, origin, feature) => {
      const list = answers.get(identityKey(identity)) ?? [];
      answers.set(
        identityKey(identity),
        list.filter((r) => r.origin !== origin || r.feature !== feature),
      );
      return ok(null);
    },
    clearData: async () => ok(null),
    deleteIdentity: async () => ok(null),
    listen: (on) => {
      listener = on;
      return () => (listener = null);
    },
  };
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
    'browser-first': 'the first browser tab: the SmartScreen question',
    'browser-ask': 'a page asks for the camera',
    'browser-dialog': "a page's own prompt",
    'browser-download': 'a download asks; one runs and one is done',
    'browser-keep': '"Keep cookies?" for the account',
    'browser-file': 'an HTML file of the project, offline',
    'browser-web': 'an HTML file with web access',
    'browser-error': 'a page that did not load',
    'browser-guard': 'the start guard refuses',
    'browser-two': 'a second browser tab as an account',
  },
  init: (world) => {
    // The mocks' own tests have no document.
    if (typeof document === 'undefined') return;
    useBrowserPort(mockPort(world));
    const flags = world.flags;
    const work: Identity = { kind: 'account', id: 'mockwork' };
    later(500, () => {
      if (PAGES.some((f) => flags.has(f))) browser.newTab('localhost:3000', CLEAN);
      if (flags.has('browser-first')) browser.newTab('docs.example.org', CLEAN);
      if (flags.has('browser-keep')) browser.newTab('https://docs.example.org/', work);
      if (flags.has('browser-two'))
        later(200, () => browser.newTab('https://docs.example.org/conpty?view=all', work));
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
