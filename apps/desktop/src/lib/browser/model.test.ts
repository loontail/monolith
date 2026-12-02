import { afterEach, describe, expect, it } from 'vitest';
import inputKinds from '../../../../../fixtures/browser/input-kinds.json';
import { en } from '$lib/i18n/en';
import { useOs } from '$lib/platform';
import { KeymapStore } from '$lib/stores/keymap.svelte';
import {
  addBlocked,
  canBeNamed,
  chordEvent,
  colorScheme,
  displayAddress,
  downloadShare,
  editable,
  errorKey,
  FEATURE_LABEL,
  fileParts,
  hostOf,
  identityKey,
  inputKind,
  isLocalIdentity,
  LOAD_ERROR,
  MAX_BLOCKED,
  paneKey,
  paneRect,
  PRIVATE,
  REASON_LABEL,
  REFUSED_LABEL,
  ruleSite,
  siteOf,
  siteState,
  sizeDone,
  sizeText,
  staysInPage,
  touches,
  wantedHosts,
  ZOOM_STEPS,
  zoomStep,
  type Blocked,
} from './model';

describe('addresses', () => {
  it('names the connection and the site as the engine spells it', () => {
    expect(siteOf('https://example.org/a')).toEqual({ host: 'example.org', connection: 'secure' });
    expect(siteOf('http://example.org/a')).toEqual({ host: 'example.org', connection: 'plain' });
    expect(siteOf('http://localhost:3000/')).toEqual({ host: 'localhost:3000', connection: 'loopback' });
    expect(siteOf('http://app.localhost/')).toMatchObject({ connection: 'loopback' });
    expect(siteOf('http://127.0.0.1:8080/')).toMatchObject({ connection: 'loopback' });
    expect(siteOf('http://[::1]:8080/')).toMatchObject({ connection: 'loopback' });
    expect(siteOf('http://127.0.0.1.example.org/')).toMatchObject({ connection: 'plain' });
    // Lookalikes stay punycode.
    expect(siteOf('https://аррӏе.com/').host).toBe('xn--80ak6aa92e.com');
    expect(siteOf('about:blank')).toEqual({ host: '', connection: 'none' });
    expect(siteOf('nonsense')).toEqual({ host: '', connection: 'none' });
    // A local page's own random host is never shown as a site.
    expect(siteOf('https://0123.monolith.test/x', true)).toEqual({ host: '', connection: 'file' });
  });

  it('names the site of a rule by its host, an unencrypted one with its scheme', () => {
    expect(ruleSite('https://example.org')).toBe('example.org');
    expect(ruleSite('http://localhost:5173')).toBe('localhost:5173');
    expect(ruleSite('http://plain.example:8080')).toBe('http://plain.example:8080');
    expect(ruleSite('null')).toBe('null');
  });

  it('names the site of what was typed without a scheme, and of nothing else', () => {
    expect(hostOf('https://example.org/a')).toBe('example.org');
    expect(hostOf(' docs.example.org/conpty ')).toBe('docs.example.org');
    expect(hostOf('localhost:3000/issues')).toBe('localhost:3000');
    expect(hostOf('example.org:8443')).toBe('example.org:8443');
    for (const none of ['', 'two words', 'word', 'about:blank', 'mailto:a@example.org', 'https://'])
      expect(hostOf(none), none).toBe('');
  });

  it('shows the site apart from the rest, and http:// only where it means something', () => {
    expect(displayAddress('https://example.org/a?b#c')).toEqual({
      scheme: '',
      host: 'example.org',
      rest: '/a?b#c',
    });
    // This computer needs no scheme; another site without encryption keeps its http://.
    expect(displayAddress('http://localhost:5173/sessions')).toEqual({
      scheme: '',
      host: 'localhost:5173',
      rest: '/sessions',
    });
    expect(displayAddress('http://tracker.example.org/')).toEqual({
      scheme: 'http://',
      host: 'tracker.example.org',
      rest: '',
    });
    // The host is the real one, not the first that looks like it.
    expect(displayAddress('https://evil.example/https://bank.example').host).toBe('evil.example');
    expect(displayAddress('nonsense')).toEqual({ scheme: '', host: '', rest: 'nonsense' });
    expect(editable('about:blank')).toBe('');
    expect(editable('https://x.example/')).toBe('https://x.example/');
  });

  it('shows a file of the project by its folder and its name', () => {
    expect(fileParts('docs/report.html')).toEqual({ dir: 'docs/', name: 'report.html' });
    expect(fileParts('docs\\previews\\page.html')).toEqual({ dir: 'docs/previews/', name: 'page.html' });
    expect(fileParts('index.html')).toEqual({ dir: '', name: 'index.html' });
  });

  it('marks the page that is there, and nothing that is only on its way', () => {
    const at = (url: string | null, more: Partial<{ local: boolean; certificate: boolean }> = {}) =>
      siteState({ url, local: false, certificate: false, ...more });
    expect(at('https://example.org/')).toBe('https');
    expect(at('http://example.org/')).toBe('http');
    expect(at('http://localhost:3000/')).toBe('loopback');
    expect(at('https://example.org/', { certificate: true })).toBe('certificate');
    expect(at('https://0123.monolith.test/x', { local: true })).toBe('file');
    for (const none of [null, 'about:blank', 'nonsense']) expect(at(none), String(none)).toBe('none');
  });
});

describe('what was blocked', () => {
  it('counts each kind once per host and stays bounded', () => {
    let list: readonly Blocked[] = [];
    list = addBlocked(list, 'request', 'vendor', 'claude.ai');
    list = addBlocked(list, 'request', 'vendor', 'claude.ai');
    list = addBlocked(list, 'frame', 'vendor', 'claude.ai');
    expect(list.map((b) => [b.what, b.count])).toEqual([
      ['request', 2],
      ['frame', 1],
    ]);
    for (let i = 0; i < 200; i++) list = addBlocked(list, 'request', 'offline', `h${i}.example`);
    expect(list).toHaveLength(MAX_BLOCKED);
  });

  it('names the hosts a local page asked the web for, and only those it may get', () => {
    const asked = [
      'cdn.example.org',
      'a.example',
      '127.0.0.1',
      'localhost',
      'x.localhost',
      'nas.local',
      'router',
      'db.internal',
      'other.monolith.test',
      'A.Example',
      '[::1]',
    ];
    let list: readonly Blocked[] = [];
    for (const host of asked) list = addBlocked(list, 'request', 'offline', host);
    list = addBlocked(list, 'navigation', 'offline', 'links.example');
    list = addBlocked(list, 'request', 'vendor', 'claude.ai');
    expect(wantedHosts(list, [])).toEqual(['a.example', 'cdn.example.org']);
    expect(wantedHosts(list, ['cdn.example.org'])).toEqual(['a.example']);
    expect(canBeNamed('xn--80ak6aa92e.com')).toBe(true);
    expect(canBeNamed('x.example; script-src *')).toBe(false);
  });

  it('has words for everything the engine can report', () => {
    for (const labels of [REFUSED_LABEL, REASON_LABEL, LOAD_ERROR, FEATURE_LABEL])
      for (const key of Object.values(labels)) expect(en[key], key).toBeTruthy();
    expect(errorKey('browserGuard')).toBe('browser.error.guard');
    expect(errorKey('blockedVendor')).toBe('browser.reason.vendor');
    // What a choice about an identity, or a file that is gone, is refused with.
    for (const code of [
      ...['profileGone', 'profileLast', 'profileLabel', 'profileLabelHidden', 'profileLabelTaken'],
      ...['browserNotCleared', 'browserNotStored', 'fileGone'],
    ])
      expect(en[errorKey(code)], code).not.toBe(en['browser.error.failed']);
    expect(errorKey('somethingNew')).toBe('browser.error.failed');
    expect(errorKey(null)).toBe('browser.error.failed');
  });

  it('says an error in one sentence without a full stop: it can be the heading of a page', () => {
    // The two that say what happens next, and the lines under a profile's name field, are sentences.
    const SENTENCES = new Set([
      'notCleared',
      'notStored',
      'profileLabel',
      'profileLabelHidden',
      'profileLabelTaken',
    ]);
    const headings = Object.entries(en).filter(
      ([key]) => key.startsWith('browser.error.') && !SENTENCES.has(key.slice('browser.error.'.length)),
    );
    expect(headings.length).toBeGreaterThan(10);
    for (const [key, text] of headings) expect(text, key).not.toMatch(/\.$/u);
  });
});

describe('keys in a page', () => {
  const keymap = new KeymapStore({ read: async () => null, write: async () => true, hand: () => {} });
  const action = (init: KeyboardEventInit | null) =>
    keymap.match(
      {
        key: init?.key ?? '',
        code: init?.code ?? '',
        ctrlKey: init?.ctrlKey ?? false,
        shiftKey: init?.shiftKey ?? false,
        altKey: init?.altKey ?? false,
        metaKey: false,
      },
      { terminal: false, modal: false, chat: false },
    );

  it('turns every chord the engine reports into the key the app knows', () => {
    const at = (ctrl: boolean, shift: boolean, alt: boolean, key: number) =>
      chordEvent({ ctrl, shift, alt, key });
    expect(action(at(true, false, false, 0x4b))).toBe('search');
    expect(action(at(true, false, false, 0x4e))).toBe('newChat');
    expect(action(at(true, false, false, 0x4a))).toBe('nextNeedsYou');
    expect(action(at(true, true, false, 0x42))).toBe('browser');
    expect(action(at(true, false, false, 0x57))).toBe('closeTab');
    expect(action(at(true, false, false, 0x09))).toBe('nextRecent');
    expect(action(at(true, false, false, 0x21))).toBe('prevTab');
    expect(action(at(true, false, false, 0x32))).toBe('tab2');
    expect(action(at(true, false, false, 0xbc))).toBe('settings');
    expect(action(at(true, false, false, 0xc0))).toBe('terminal');
    expect(action(at(true, false, true, 0x42))).toBe('rightSide');
    expect(at(false, false, false, 0x7f)).toBeNull();
    // Every chord the app hands to the engine comes back as a key the app acts on.
    for (const chord of keymap.engineChords())
      expect(action(chordEvent(chord)), JSON.stringify(chord)).not.toBeNull();
  });

  it('keeps the browser keys to the pane and out of the app table', () => {
    const key = (code: string, more: Partial<KeyboardEvent> = {}) => ({
      code,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ...more,
    });
    const cases: [ReturnType<typeof key>, string][] = [
      [key('KeyL', { ctrlKey: true }), 'address'],
      [key('KeyT', { ctrlKey: true }), 'newTab'],
      [key('KeyR', { ctrlKey: true }), 'reload'],
      [key('F5'), 'reload'],
      [key('F12'), 'devTools'],
      [key('KeyI', { ctrlKey: true, shiftKey: true }), 'devTools'],
      [key('ArrowLeft', { altKey: true }), 'back'],
      [key('ArrowRight', { altKey: true }), 'forward'],
      [key('KeyF', { ctrlKey: true }), 'find'],
      [key('F3'), 'findNext'],
      [key('F3', { shiftKey: true }), 'findPrevious'],
      [key('Equal', { ctrlKey: true, key: '=' }), 'zoomIn'],
      [key('Equal', { ctrlKey: true, shiftKey: true, key: '+' }), 'zoomIn'],
      [key('NumpadAdd', { ctrlKey: true, key: '+' }), 'zoomIn'],
      // A plus of its own, and the minus where a US keyboard has its slash, on a German keyboard.
      [key('BracketRight', { ctrlKey: true, key: '+' }), 'zoomIn'],
      [key('Slash', { ctrlKey: true, key: '-' }), 'zoomOut'],
      [key('Minus', { ctrlKey: true, key: '-' }), 'zoomOut'],
      [key('NumpadSubtract', { ctrlKey: true, key: '-' }), 'zoomOut'],
      [key('Digit0', { ctrlKey: true, key: '0' }), 'zoomReset'],
      [key('Numpad0', { ctrlKey: true, key: '0' }), 'zoomReset'],
    ];
    for (const [event, what] of cases) {
      expect(paneKey(event)).toBe(what);
      expect(action(event), what).toBeNull();
    }
    expect(paneKey(key('KeyT', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(paneKey(key('ArrowLeft'))).toBeNull();
    expect(paneKey(key('KeyA', { ctrlKey: true }))).toBeNull();
    for (const none of [
      key('KeyF'),
      key('KeyF', { ctrlKey: true, shiftKey: true }),
      key('KeyF', { ctrlKey: true, altKey: true }),
      key('F3', { ctrlKey: true, altKey: true }),
      key('Equal'),
      key('Minus', { ctrlKey: true, shiftKey: true, key: '_' }),
      key('Digit0', { ctrlKey: true, shiftKey: true, key: ')' }),
      // A German keyboard's keys where a US one has its = and -.
      key('Equal', { ctrlKey: true, key: 'Dead' }),
      key('Minus', { ctrlKey: true, key: 'ß' }),
      key('F5', { shiftKey: true }),
      key('ArrowLeft', { altKey: true, shiftKey: true }),
      key('ArrowLeft', { altKey: true, ctrlKey: true }),
    ])
      expect(paneKey(none), JSON.stringify(none)).toBeNull();
    // A digit's key stays the app's, also where the layout types a sign with it (Czech, French).
    for (const sign of ['+', '-', '=']) {
      const digit = key('Digit1', { ctrlKey: true, key: sign });
      expect([paneKey(digit), action(digit)], sign).toEqual([null, 'chatTab']);
    }
  });

  it('turns the chords a page hands over into the pane keys', () => {
    const pressed = (key: number, more: Partial<Record<'ctrl' | 'shift' | 'alt', boolean>> = {}) => {
      const event = chordEvent({ ctrl: false, shift: false, alt: false, ...more, key });
      expect(event, String(key)).not.toBeNull();
      return paneKey({ code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...event });
    };
    const ctrl = { ctrl: true };
    for (const [key, more, what] of [
      [0x46, ctrl, 'find'],
      [0x72, {}, 'findNext'],
      [0x72, { shift: true }, 'findPrevious'],
      [0xbb, ctrl, 'zoomIn'],
      [0xbb, { ctrl: true, shift: true }, 'zoomIn'],
      [0x6b, ctrl, 'zoomIn'],
      [0xbd, ctrl, 'zoomOut'],
      [0x6d, ctrl, 'zoomOut'],
      [0x30, ctrl, 'zoomReset'],
      [0x60, ctrl, 'zoomReset'],
      [0x4c, ctrl, 'address'],
      [0x74, {}, 'reload'],
      [0x25, { alt: true }, 'back'],
    ] as const)
      expect(pressed(key, more), `${key} ${JSON.stringify(more)}`).toBe(what);
  });

  it('leaves the focus in the page for what the page does', () => {
    for (const stays of ['reload', 'back', 'forward', 'devTools', 'findNext', 'zoomIn', 'zoomReset'] as const)
      expect(staysInPage(stays), stays).toBe(true);
    for (const goes of ['address', 'newTab', 'find', null] as const)
      expect(staysInPage(goes), String(goes)).toBe(false);
  });
});

describe('zoom and colours', () => {
  it('steps through the sizes', () => {
    const all: number[] = [];
    for (let at = 25; all.at(-1) !== 500; at = zoomStep(at, 'in')) all.push(at);
    expect(all).toEqual([...ZOOM_STEPS]);
    expect([zoomStep(500, 'in'), zoomStep(25, 'out'), zoomStep(333, 'reset')]).toEqual([500, 25, 100]);
    expect([zoomStep(100, 'out'), zoomStep(121, 'in'), zoomStep(121, 'out')]).toEqual([90, 125, 110]);
  });

  it('follow the theme, or the system with it', () => {
    expect((['dark', 'light', 'system'] as const).map(colorScheme)).toEqual(['dark', 'light', 'auto']);
  });
});

describe('placing (airspace)', () => {
  const slot = { x: 264, y: 76, width: 900, height: 600 };

  it('makes room for what stays over the pane', () => {
    expect(paneRect(slot, [])).toEqual(slot);
    // A tall one takes a column, a notice takes rows.
    const panel = { x: 900, y: 52, width: 300, height: 640 };
    expect(paneRect(slot, [panel])).toEqual({ ...slot, width: 636 });
    const notice = { x: 780, y: 600, width: 360, height: 60 };
    expect(paneRect(slot, [notice])).toEqual({ ...slot, height: 524 });
    expect(paneRect(slot, [panel, notice])).toEqual({ ...slot, width: 636, height: 524 });
    // Elsewhere, or empty: nothing changes.
    expect(
      paneRect(slot, [
        { x: 0, y: 0, width: 100, height: 50 },
        { x: 300, y: 300, width: 0, height: 0 },
      ]),
    ).toEqual(slot);
    // Nothing sensible left: hidden.
    expect(paneRect(slot, [{ x: 200, y: 52, width: 1000, height: 640 }])).toBeNull();
    expect(paneRect({ ...slot, height: 20 }, [])).toBeNull();
  });

  it('knows what touches it', () => {
    expect(touches(slot, { x: 0, y: 0, width: 1400, height: 900 })).toBe(true);
    expect(touches(slot, { x: 1000, y: 70, width: 200, height: 20 })).toBe(true);
    expect(touches(slot, { x: 1000, y: 40, width: 200, height: 36 })).toBe(false);
    expect(touches(slot, { x: 10, y: 100, width: 200, height: 300 })).toBe(false);
    expect(touches(slot, { x: 400, y: 200, width: 0, height: 0 })).toBe(false);
  });
});

describe('the address bar (one table with the core)', () => {
  it('tells an address from words, and takes neither invisible characters nor what is too long', () => {
    expect(inputKinds.length).toBeGreaterThan(60);
    for (const { text, kind } of inputKinds) expect(inputKind(text), JSON.stringify(text)).toBe(kind);
    // In bytes, as the core counts.
    expect(inputKind('a'.repeat(8 * 1024))).toBe('search');
    expect(inputKind('a'.repeat(8 * 1024 + 1))).toBe('invalid');
    expect(inputKind('\u00e4'.repeat(4 * 1024))).toBe('search');
    expect(inputKind('\u00e4'.repeat(4 * 1024 + 1))).toBe('invalid');
  });

  it('reads a long run of spaces as fast as any other text', () => {
    // A page can put one on the clipboard, and it is read on the UI thread.
    const spaces = ' '.repeat(1_000_000);
    const started = performance.now();
    expect(inputKind(`a${spaces}b`)).toBe('invalid');
    expect(inputKind(`a${spaces}`)).toBe('search');
    expect(inputKind(`${spaces}example.com${spaces}`)).toBe('address');
    expect(inputKind(spaces)).toBe('empty');
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('downloads, identities, search', () => {
  it('shows a share only when the size is known', () => {
    expect(downloadShare({ received: 5, total: 10 })).toBe(0.5);
    expect(downloadShare({ received: 20, total: 10 })).toBe(1);
    expect(downloadShare({ received: 5, total: null })).toBeNull();
    expect(downloadShare({ received: null, total: 10 })).toBe(0);
  });

  it('tells identities apart', () => {
    expect(identityKey({ kind: 'profile', id: 'a' })).not.toBe(identityKey({ kind: 'profile', id: 'b' }));
    expect(identityKey({ kind: 'profile', id: 'private' })).not.toBe(identityKey(PRIVATE));
    expect(identityKey(PRIVATE)).toBe('private');
    expect(identityKey({ kind: 'localWeb', id: 2 })).toBe('localWeb:2');
    expect(isLocalIdentity({ kind: 'localWeb', id: 2 }) && isLocalIdentity({ kind: 'localPages' })).toBe(
      true,
    );
    expect(isLocalIdentity(PRIVATE) || isLocalIdentity({ kind: 'profile', id: 'a' })).toBe(false);
  });

  it('says sizes as the strips do', () => {
    expect(sizeText(512)).toBe('512 B');
    expect(sizeText(88 * 1024)).toBe('88 KB');
    expect(sizeText(2.4 * 1024 * 1024)).toBe('2.4 MB');
    expect(sizeText(18 * 1024 * 1024)).toBe('18 MB');
    // From 1024 MB on, gigabytes: a 4.7 GB disk image, and 123 456 789 012 bytes.
    expect(sizeText(1024 * 1024 * 1024)).toBe('1 GB');
    expect(sizeText(4.7e9)).toBe('4.4 GB');
    expect(sizeText(123_456_789_012)).toBe('115 GB');
    expect(sizeDone(1.2 * 1024 * 1024, 2.4 * 1024 * 1024)).toBe('1.2');
    expect(sizeDone(2.2e9, 4.7e9)).toBe('2');
    expect(sizeDone(1.5 * 1024 ** 3, 4.7e9)).toBe('1.5');
    expect(sizeDone(44 * 1024, 88 * 1024)).toBe('44');
    expect(sizeDone(100, 512)).toBe('100');
  });
});

describe('the pane keys on macOS', () => {
  afterEach(() => useOs(null));
  const press = (code: string, init: Partial<KeyboardEvent> = {}) => ({
    code,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...init,
  });

  it('take ⌘ for Ctrl, ⌘[ and ⌘] for back and forward, and leave Control and Option to the page', () => {
    useOs('macos');
    expect(paneKey(press('KeyL', { metaKey: true }))).toBe('address');
    expect(paneKey(press('KeyT', { metaKey: true }))).toBe('newTab');
    expect(paneKey(press('Equal', { metaKey: true, key: '=' }))).toBe('zoomIn');
    expect(paneKey(press('BracketLeft', { metaKey: true, key: '[' }))).toBe('back');
    expect(paneKey(press('BracketRight', { metaKey: true, key: ']' }))).toBe('forward');
    // A layout that types a plus on that key zooms.
    expect(paneKey(press('BracketRight', { metaKey: true, key: '+' }))).toBe('zoomIn');
    expect(paneKey(press('F5'))).toBe('reload');
    expect(paneKey(press('KeyL', { ctrlKey: true }))).toBeNull();
    expect(paneKey(press('ArrowLeft', { altKey: true }))).toBeNull();
    expect(paneKey(press('KeyR', { metaKey: true, ctrlKey: true }))).toBeNull();
  });

  it('open the page’s inspector on ⌥⌘I, as Safari does, and F12', () => {
    useOs('macos');
    expect(paneKey(press('KeyI', { metaKey: true, altKey: true }))).toBe('devTools');
    expect(paneKey(press('F12'))).toBe('devTools');
    expect(paneKey(press('KeyI', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(paneKey(press('KeyI', { metaKey: true, shiftKey: true }))).toBeNull();
    expect(paneKey(press('KeyI', { metaKey: true, altKey: true, shiftKey: true }))).toBeNull();
  });

  it('read a chord a page hands over with ⌘ as its primary modifier, Control with Tab and `', () => {
    useOs('macos');
    const at = (key: number, alt = false) => chordEvent({ ctrl: true, shift: false, alt, key });
    expect(at(0x4c)).toMatchObject({ metaKey: true, ctrlKey: false, code: 'KeyL' });
    expect(at(0x49, true)).toMatchObject({ metaKey: true, altKey: true, ctrlKey: false, code: 'KeyI' });
    expect(at(0x09)).toMatchObject({ metaKey: false, ctrlKey: true, code: 'Tab' });
    expect(at(0xc0)).toMatchObject({ metaKey: false, ctrlKey: true, code: 'Backquote' });
    expect(paneKey({ ...press(''), ...at(0x4c) })).toBe('address');
    expect(paneKey({ ...press(''), ...at(0x49, true) })).toBe('devTools');
  });
});
