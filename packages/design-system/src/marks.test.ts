// What marks, badges and text say and to whom: names, roles, values, and nothing from outside but
// #rrggbb in a style.

import { createRawSnippet, type Component } from 'svelte';
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { AVATAR_COLORS, identityMark, identityPicture, MARK_GLYPHS, RING_COLORS } from './base/identity';
import {
  AccountAvatar,
  AvatarRing,
  ProjectMark,
  BrandMark,
  BrowserProfileMark,
  CodeText,
  CountBadge,
  Divider,
  HostAccount,
  HostLogo,
  Keys,
  KeysText,
  markName,
  MonoText,
  ProfileRing,
  ProgressBar,
  RefPill,
  Spinner,
  StateMark,
  StatusLetter,
  Tip,
  type MarkState,
} from '.';
import { GLYPH_ICONS, glyphIcon, glyphNudge, glyphWeight } from './glyphs';
import * as icons from './icons';
import { fileIcons } from './icons/files/load.svelte';
import { letterWidth } from './letters';
import { TURN_MS, turnPhase } from './Spinner.svelte';

const PROJECT_COLOR = '#4a7193';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown>): string =>
  render(component, { props }).body;
/** The attributes of the first tag of a rendered component. */
function tag(html: string): Record<string, string> {
  const open = /<[a-z]+((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/.exec(html)?.[1] ?? '';
  return Object.fromEntries([...open.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
}
const text = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

describe('a state mark', () => {
  const names: Record<MarkState, string | undefined> = {
    working: 'Working',
    needsYou: 'Needs you',
    result: 'New result',
    done: 'Finished',
    failed: 'Failed',
    stopped: 'Stopped',
    available: 'Available',
    off: 'Off',
    none: undefined,
  };

  it.each(Object.entries(names) as [MarkState, string | undefined][])(
    '%s has its name and tooltip',
    (state, name) => {
      const attributes = tag(show(StateMark, { state }));
      expect(attributes['data-mark']).toBe(state);
      expect(attributes['aria-label']).toBe(name);
      expect(attributes['data-tip']).toBe(name);
      expect(attributes.role).toBe(name === undefined ? undefined : 'img');
      expect(attributes['aria-hidden']).toBe(name === undefined ? 'true' : undefined);
      expect(markName(state) === null).toBe(name === undefined);
    },
  );

  it('takes another name, but none where there is nothing to name', () => {
    expect(tag(show(StateMark, { state: 'failed', label: 'Interrupted' }))['aria-label']).toBe('Interrupted');
    expect(tag(show(StateMark, { state: 'none', label: 'Interrupted' }))['aria-label']).toBeUndefined();
  });

  it('spins only while it works', () => {
    expect(show(StateMark, { state: 'working' })).toContain('spinner');
    expect(show(StateMark, { state: 'needsYou' })).not.toContain('spinner');
    expect(tag(show(Spinner, { size: 9 }))['aria-hidden']).toBe('true');
  });

  it('turns in step with the clock: one drawn anew goes on where the others are, not from the top', () => {
    expect(turnPhase(0)).toBe(0);
    expect(turnPhase(TURN_MS * 3 + 250.4)).toBe(250);
    expect(turnPhase(null)).toBe(0);
    vi.spyOn(performance, 'now').mockReturnValue(TURN_MS * 7 + 480);
    try {
      expect(tag(show(Spinner, {})).style).toContain('animation-delay: -480ms');
      const ring = show(AvatarRing, {
        state: 'working',
        children: createRawSnippet(() => ({ render: () => '<b>P</b>' })),
      });
      expect(/<svg class="halo[^"]*"[^>]*style="([^"]*)"/.exec(ring)?.[1]).toContain(
        'animation-delay: -480ms',
      );
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('identity', () => {
  /** The colours a mark's style gives, by their property. */
  const shades = (style: string) =>
    Object.fromEntries(
      [...style.matchAll(/(--(?:tile|rim)[a-z-]*): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]),
    );
  /** What a mark's tile of a colour sets: its stops by theme, its sign's shade and Fog's edge. */
  const tileOf = (color: string) => {
    const { tile, sign, edge } = identityMark(color);
    return {
      '--tile-from-light': tile.light.from,
      '--tile-to-light': tile.light.to,
      '--tile-from-dark': tile.dark.from,
      '--tile-to-dark': tile.dark.to,
      '--tile-ink': sign,
      '--tile-edge': edge,
    };
  };

  it('an avatar draws one letter on the pastel tile of its colour, and is decoration without a name', () => {
    const plain = show(AccountAvatar, { letter: 'Personal', color: AVATAR_COLORS[0] });
    expect(tag(plain)['data-letters']).toBe('P');
    expect(tag(plain)['aria-hidden']).toBe('true');
    expect(text(plain)).toBe('');
    expect(tag(plain).class).toContain('identity-tile');
    expect(shades(tag(plain).style ?? '')).toEqual(tileOf(AVATAR_COLORS[0] as string));
    // A circle at every size; a browser profile and a project are rounded squares.
    const big = tag(show(AccountAvatar, { letter: 'P', color: AVATAR_COLORS[0], size: 44 }));
    expect(big.class).toContain('rounded-full');
    expect(big.style).not.toMatch(/radius/u);
    const named = tag(show(AccountAvatar, { letter: 'W', color: AVATAR_COLORS[1], label: 'Claude Work' }));
    expect([named.role, named['aria-label'], named['data-tip']]).toEqual([
      'img',
      'Claude Work',
      'Claude Work',
    ]);
  });

  it('an avatar or a browser profile draws the sign chosen for it instead of the letter', () => {
    for (const component of [AccountAvatar, BrowserProfileMark] as const) {
      const html = show(component as Component, {
        letter: 'W',
        label: 'Work',
        color: AVATAR_COLORS[1],
        glyph: 'rocket',
      });
      expect(tag(html)['data-glyph']).toBe('rocket');
      expect(tag(html)['data-letters']).toBeUndefined();
      expect(html).toContain('lucide-rocket');
      expect(text(html)).toBe('');
      // The letter, for the letter and for what is no sign.
      for (const glyph of ['initial', 'logo', null]) {
        const plain = tag(
          show(component as Component, { letter: 'W', label: 'Work', color: AVATAR_COLORS[1], glyph }),
        );
        expect([plain['data-letters'], plain['data-glyph']]).toEqual(['W', undefined]);
      }
    }
  });

  it('an emoji stands on the same tile as a letter: the 3D picture at every size', () => {
    for (const component of [AccountAvatar, BrowserProfileMark] as const) {
      const at = (size: number, emoji: unknown) =>
        show(component as Component, { letter: 'W', label: 'Work', color: AVATAR_COLORS[1], emoji, size });
      const small = at(16, 'fox');
      expect(tag(small)['data-emoji']).toBe('fox');
      expect(tag(small).class).toContain('identity-tile');
      expect(shades(tag(small).style ?? '')).toEqual(tileOf(AVATAR_COLORS[1] as string));
      expect(small).toContain('src="/emoji/3d/fox.webp"');
      expect(small).toMatch(/width="12" height="12"/);
      const large = at(44, 'waving_hand-dark');
      expect(large).toContain('src="/emoji/3d/waving_hand-dark.webp"');
      expect(large).toMatch(/width="30" height="30"/);
      // What is no emoji's id reaches no address: the letter stands.
      for (const bad of ['../fox', 'Fox', 'fox.webp', 'fox-purple']) {
        const plain = at(26, bad);
        expect([tag(plain)['data-letters'], plain.includes('<img')], bad).toEqual(['W', false]);
      }
    }
    const project = show(ProjectMark, {
      glyph: 'rocket',
      letters: 'AT',
      color: PROJECT_COLOR,
      emoji: 'fox',
      size: 28,
    });
    expect([tag(project)['data-project-mark'], tag(project)['data-emoji']]).toEqual(['emoji', 'fox']);
    expect(project).not.toContain('lucide-rocket');
  });

  it('letters of its own: two from 26 px, one under', () => {
    const at = (size: number) =>
      tag(show(AccountAvatar, { letter: 'C', color: AVATAR_COLORS[0], letters: 'cp', size }));
    expect(at(44)['data-letters']).toBe('CP');
    expect(at(26)['data-letters']).toBe('CP');
    expect(at(18)['data-letters']).toBe('C');
    expect(at(44).style).toContain('font-size: 17px');
    const profile = tag(
      show(BrowserProfileMark, { label: 'Work', color: AVATAR_COLORS[1], letters: 'WK', size: 40 }),
    );
    expect(profile['data-letters']).toBe('WK');
  });

  it('every sign has a drawing, and only the letter has none', () => {
    expect(Object.keys(GLYPH_ICONS)).toEqual(MARK_GLYPHS.filter((g) => g !== 'initial'));
    expect(MARK_GLYPHS.map((g) => glyphIcon(g) === null)).toEqual(MARK_GLYPHS.map((g) => g === 'initial'));
  });

  it('a browser profile draws the first letter of its name in a tab of its colour', () => {
    const mark = (label: string, more: Record<string, unknown> = {}) =>
      tag(show(BrowserProfileMark, { label, color: RING_COLORS[1], ...more }));
    expect(['work', 'Open source', 'ёлка', '😀x', ''].map((l) => mark(l)['data-letters'])).toEqual([
      'W',
      'O',
      'Ё',
      '😀',
      '?',
    ]);
    const plain = show(BrowserProfileMark, { label: 'Work', color: RING_COLORS[1], size: 24 });
    expect(text(plain)).toBe('');
    expect(tag(plain).class).toContain('identity-tile');
    expect(shades(tag(plain).style ?? '')).toEqual(tileOf(RING_COLORS[1] as string));
    expect(tag(plain).style).toContain('width: 24px');
    // A place, as a project: a rounded square, never an account's circle or a ring.
    expect(tag(plain).class).not.toContain('rounded-full');
    expect(tag(plain).style).toContain('border-radius: 7px');
    // Its name stands beside it, but where it stands alone.
    expect([tag(plain)['aria-hidden'], tag(plain).role]).toEqual(['true', undefined]);
    const alone = mark('Work', { alone: true });
    expect([alone.role, alone['aria-label'], alone['data-tip']]).toEqual(['img', 'Work', 'Work']);
  });

  it('weighs a sign by its mark: an even box on whole pixels, a line that grows slower', () => {
    const steps = [16, 20, 26, 34, 44].map((size) => [glyphWeight(size).box, glyphWeight(size).line]);
    expect(steps).toEqual([
      [12, 1.25],
      [14, 1.4],
      [18, 1.5],
      [22, 1.75],
      [28, 2],
    ]);
    for (let size = 10; size <= 64; size++) expect(glyphWeight(size).box % 2, `${size}`).toBe(0);
    expect([16, 20, 34, 44].map((size) => glyphWeight(size).letter)).toEqual([12, 12, 17, 21]);
    // A sign whose weight is off its square's middle stands moved towards it; others stand still.
    expect(glyphNudge('briefcase', 24)).toBe('0px 0.9px');
    expect(glyphNudge('user', 24)).toBeUndefined();
    expect(glyphNudge('__proto__', 24)).toBeUndefined();
    const avatar = tag(
      show(AccountAvatar, { letter: 'P', color: AVATAR_COLORS[0], glyph: 'heart', size: 16 }),
    );
    expect(avatar.style).toContain('--glyph-line: 1.25px');
    expect(avatar.style).toContain('font-size: 12px');
  });

  it('a project is a square with round corners, on the tile an account has; neutral without a colour', () => {
    const color = PROJECT_COLOR;
    const filled = tag(show(ProjectMark, { glyph: 'map', letters: 'A', color, size: 20 }));
    expect(filled.class).toContain('identity-tile');
    expect(filled.style).toContain('border-radius: 6px');
    expect(shades(filled.style ?? '')).toEqual(tileOf(color));
    const emoji = tag(show(ProjectMark, { glyph: 'initial', letters: 'A', color, emoji: 'fox', size: 20 }));
    expect(emoji.class).toContain('identity-tile');
    const plain = tag(show(ProjectMark, { glyph: 'initial', letters: 'A', color: null, size: 20 }));
    expect(plain.class).not.toContain('identity-tile');
    expect(plain.style).not.toContain('--tile');
  });

  it('a stored colour the palette has not still draws its tile; what is no colour draws slate', () => {
    // A colour the palette had once, and one it never had: stored, they still draw.
    for (const color of ['#5b8def', '#5B8DEF', '#12877d']) {
      const mark = tag(show(AccountAvatar, { letter: 'P', color }));
      expect(shades(mark.style ?? '')).toEqual(tileOf(color));
    }
    // Whatever is not #rrggbb draws as slate.
    const odd = tag(show(BrowserProfileMark, { label: 'Work', color: 'nonsense' }));
    expect(shades(odd.style ?? '')).toEqual(tileOf('#677181'));
  });

  it('a Git profile draws its initials in a ring of its colour around a tint of it, by theme', () => {
    const ring = tag(show(ProfileRing, { initials: 'Pe', color: RING_COLORS[2], size: 20 }));
    expect(ring.class).toContain('identity-ring');
    expect(ring.class).toContain('rounded-full');
    const { ring: ends, inside } = identityMark(RING_COLORS[2] as string);
    expect(shades(ring.style ?? '')).toEqual({
      '--rim-from': ends[0],
      '--rim-to': ends[1],
      '--rim-dark': inside.dark.ground,
      '--rim-ink-dark': inside.dark.ink,
      '--rim-light': inside.light.ground,
      '--rim-ink-light': inside.light.ink,
    });
    // With an e-mail: the picture it makes in the ring's colour instead of the letters.
    const pictured = show(ProfileRing, {
      initials: 'Pe',
      color: RING_COLORS[2],
      picture: 'Sam@Home.example',
      size: 24,
    });
    expect(tag(pictured)['data-letters']).toBeUndefined();
    expect(tag(pictured).class).not.toContain('before:content');
    expect(pictured).toContain('data-identity-picture');
    expect(pictured).toContain(
      `fill="${identityPicture('sam@home.example', RING_COLORS[2] as string).ground}"`,
    );
    // Without a colour: the neutral ring, its letters, and no colour of its own.
    expect(tag(show(ProfileRing, { initials: 'Pe', color: '', picture: 'x@y.z' }))['data-letters']).toBe('P');
    const neutral = tag(show(ProfileRing, { initials: 'Pe', color: '', size: 20 }));
    expect(neutral.class).not.toContain('identity-ring');
    expect(neutral.class).toContain('border-line-strong');
    expect(neutral.style).not.toContain('--rim');
  });

  it('an author who is none of the profiles: a picture and a ring in the hue of their address', () => {
    const made = identityPicture('k.kim@work.example');
    const html = show(ProfileRing, { initials: 'Ki', color: '', author: 'K.Kim@Work.example ', size: 20 });
    const ring = tag(html);
    expect(ring.class).toContain('identity-ring');
    expect(ring['data-letters']).toBeUndefined();
    // Only the ring's ends: the tint inside is never seen.
    expect(shades(ring.style ?? '')).toEqual({ '--rim-from': made.ring[0], '--rim-to': made.ring[1] });
    expect(html).toContain(`fill="${made.ground}"`);
    expect(html).toContain(`fill="${made.ink}"`);
    expect(html).toContain('shape-rendering="crispEdges"');
    // A colour given beside it stands aside, and a photo stands in the picture's place, in the same ring.
    const photo = show(ProfileRing, {
      initials: 'Ki',
      color: RING_COLORS[0],
      author: 'k.kim@work.example',
      photo: 'data:image/png;base64,AAAA',
    });
    expect(photo).toContain('data-photo');
    expect(photo).not.toContain('data-identity-picture');
    expect(shades(tag(photo).style ?? '')).toEqual({ '--rim-from': made.ring[0], '--rim-to': made.ring[1] });
    // No address is no author: without a colour, the neutral ring.
    expect(tag(show(ProfileRing, { initials: 'Ki', color: '', author: '  ' })).class).not.toContain(
      'identity-ring',
    );
  });

  it('lets only #rrggbb into a style', () => {
    const hostile = 'red;background:url(https://example.com/x)';
    for (const [component, props] of [
      [AccountAvatar, { letter: 'P', color: hostile }],
      [ProfileRing, { initials: 'Pe', color: hostile }],
      [BrowserProfileMark, { label: 'Personal', color: hostile }],
    ] as const) {
      const html = show(component as Component, props);
      expect(html).not.toContain('url(');
      expect(html).not.toContain('red;');
    }
  });

  it('shows whole characters, and a question mark for nothing', () => {
    expect(tag(show(AccountAvatar, { letter: '😀x', color: AVATAR_COLORS[0] }))['data-letters']).toBe('😀');
    expect(tag(show(AccountAvatar, { letter: '', color: AVATAR_COLORS[0] }))['data-letters']).toBe('?');
    expect(
      tag(show(ProfileRing, { initials: 'Personal', color: AVATAR_COLORS[0], size: 24 }))['data-letters'],
    ).toBe('Pe');
    // A small ring holds one letter.
    expect(tag(show(ProfileRing, { initials: 'Personal', color: AVATAR_COLORS[0] }))['data-letters']).toBe(
      'P',
    );
  });

  it('draws a host by its own mark in its own colour', () => {
    const logo = (kind: 'github' | 'gitlab', label?: string) => tag(show(HostLogo, { kind, label }));
    expect(logo('github')).toMatchObject({ 'data-host-logo': 'github', 'aria-hidden': 'true' });
    expect(logo('github').class).toContain('text-fg');
    expect(logo('gitlab').class).toContain('text-host-gitlab');

    expect(logo('gitlab', 'GitLab')).toMatchObject({ role: 'img', 'aria-label': 'GitLab' });
    // An account: its picture only from a data: address, else its letter; an owner has no mark.
    const pictured = show(HostAccount, {
      name: 'sreed',
      picture: 'data:image/png;base64,AAAA',
      kind: 'github',
    });
    expect(pictured).toContain('src="data:image/png;base64,AAAA"');
    expect(pictured).toContain('data-host-logo="github"');
    const away = show(HostAccount, { name: 'sreed', picture: 'https://example.com/a.png' });
    expect(away).not.toContain('<img');
    expect(away).toContain('data-letters="S"');
    // Its letter on the pastel tile of a colour its name picks, as an account's.
    expect(away).toContain('identity-tile');
    expect(away).toContain('--tile-ink: #');
    expect(show(HostAccount, { name: 'atlas-dev', kind: 'github', square: true })).not.toContain(
      'data-host-logo',
    );
  });

  it('narrows two wide letters to their ring, and no others', () => {
    const fit = (initials: string, size: number) =>
      tag(show(ProfileRing, { initials, color: AVATAR_COLORS[0], size })).style?.includes('--fit');
    expect([fit('Pe', 24), fit('OS', 24), fit('MW', 22), fit('MW', 44), fit('MW', 18)]).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);
    // Also where the letters are not Latin: Йё and Éé are as wide as without their accents.
    expect(['МШ', 'ЖШ', 'ЩЩ', 'ЮЖ', '王明', '한국'].map((two) => fit(two, 22))).toEqual(Array(6).fill(true));
    expect(['ИІ', 'Йё', 'Éé', 'СК', 'ΟΑ'].map((two) => fit(two, 22))).toEqual(Array(5).fill(false));
  });

  it('knows about how wide a letter is, in any script', () => {
    for (const [letter, width] of [
      ['I', 0.3],
      ['W', 1],
      ['Щ', 1.05],
      ['Й', letterWidth('И')],
      ['é', letterWidth('e')],
      ['7', letterWidth('H')],
      ['王', 1],
      ['ש', 1],
      ['😀', 1.4],
    ] as const)
      expect(letterWidth(letter), letter).toBe(width);
  });
});

describe('badges and pills', () => {
  it('the Inbox count is not there at 0, and ends at 99', () => {
    expect(text(show(CountBadge, { value: 0, label: 'x' }))).toBe('');
    expect(show(CountBadge, { value: 0, label: 'x' })).not.toContain('<span');
    const two = show(CountBadge, { value: 2, label: '2 chats need you' });
    expect([text(two), tag(two).role, tag(two)['aria-label']]).toEqual(['2', 'img', '2 chats need you']);
    expect(text(show(CountBadge, { value: 100, label: 'x' }))).toBe('99+');
    expect(text(show(CountBadge, { value: 99, label: 'x' }))).toBe('99');
  });

  it('a ref shows its name as text, whatever it is', () => {
    const html = show(RefPill, { kind: 'local', name: '<img src=x>' });
    expect(text(html.replaceAll('&lt;', '[').replaceAll('>', '>'))).toContain('[img src=x');
    expect(html).not.toContain('<img');
    expect(tag(html)['data-ref']).toBe('local');
  });

  it('a ref’s mark before its name keeps its room however narrow the pill: the name gives way', () => {
    /** The class of the part with the name (and the mark before it). */
    const named = (props: Record<string, unknown>) =>
      /<span class="([^"]*)"[^>]*data-ref-name/.exec(show(RefPill, props))?.[1] ?? '';
    const places = { local: true, remote: true };
    // Its left padding, the 12 px mark and the gap: the places after it are never drawn over.
    for (const props of [
      { kind: 'head', name: 'main', current: true, places },
      { kind: 'head', name: 'a1b2c3d', detached: true },
      { kind: 'tag', name: 'v1.0' },
    ]) {
      expect(named(props), JSON.stringify(props)).toContain('min-w-[21px]');
    }
    expect(named({ kind: 'local', name: 'task/x', places })).toContain('min-w-0');
  });

  it('Git’s letters have names; an untracked file is shown as added, a moved one says from where', () => {
    const letter = (status: string) => {
      const html = show(StatusLetter, { status });
      return [text(html), tag(html)['aria-label']];
    };
    expect(['M', 'T', 'A', '?', 'D', 'R', 'C', '!'].map(letter)).toEqual([
      ['M', 'Modified'],
      ['T', 'Type changed'],
      ['A', 'Added'],
      ['A', 'Untracked'],
      ['D', 'Deleted'],
      ['R', 'Renamed'],
      ['C', 'Copied'],
      ['!', 'Conflict'],
    ]);
    const said = (props: Record<string, unknown>) => {
      const attributes = tag(show(StatusLetter, props));
      return [attributes['aria-label'], attributes['data-tip'], attributes['aria-description']];
    };
    expect(said({ status: 'M' })).toEqual(['Modified', undefined, undefined]);
    expect(said({ status: 'R', from: 'a.rs', to: 'b.rs' })).toEqual([
      'Renamed',
      'a.rs -> b.rs',
      'a.rs -> b.rs',
    ]);
    expect(said({ status: 'R', from: 'a.rs' })).toEqual(['Renamed', 'a.rs', 'a.rs']);
  });
});

describe('text and lines', () => {
  it('keys are caps, one for each key, at either size and in any tone', () => {
    const caps = show(Keys, { keys: ['Ctrl', 'Shift', 'G'] });
    expect(caps.match(/<kbd/g)).toHaveLength(3);
    expect(text(caps)).toBe('Ctrl Shift G');
    expect(tag(caps)['data-keys']).toBe('md');
    const small = show(Keys, { keys: ['Ctrl', 'K'], size: 'sm', tone: 'muted' });
    expect(small.match(/<kbd/g)).toHaveLength(2);
    expect(text(small)).toBe('Ctrl K');
    expect(tag(small)['data-keys']).toBe('sm');
    expect(tag(small).class).toContain('text-muted');
  });

  it('words that name keys draw them as caps, in the colour of the words', () => {
    const html = show(KeysText, {
      message: 'settings.keys.needsModifier',
      keys: { ctrl: ['Ctrl'], alt: ['Alt'] },
    });
    expect(html.match(/<kbd/g)).toHaveLength(2);
    expect(html).toContain('data-keys-tone="inherit"');
    expect(text(html)).toBe('Needs Ctrl or Alt');
    // A message without keys is its words.
    expect(text(show(KeysText, { message: 'settings.keys.reserved', keys: {} }))).toBe(
      'Windows keeps this one',
    );
  });

  it('a path is cut from the left and keeps its own order', () => {
    const html = show(MonoText, { text: 'C:\\src\\\u202Egnp.exe', path: true });
    expect(html).toContain('[direction:rtl]');
    expect(html).toContain('data-cut-text');
    expect(html).toMatch(/<bdi dir="ltr">(?:<!--[^>]*-->)*C:\\src\\\u202Egnp\.exe/u);
    expect(show(MonoText, { text: '3f9c2ab' })).not.toContain('direction');
  });

  it('a bar says how much, within its bounds, and turns amber at 80', () => {
    const bar = (value: number, extra: Record<string, unknown> = {}) => {
      const html = show(ProgressBar, { value, label: 'Week', ...extra });
      return [tag(html)['aria-valuenow'], html.includes('bg-attention-fill')];
    };
    expect(bar(38)).toEqual(['38', false]);
    expect(bar(79.6)).toEqual(['80', false]);
    expect(bar(80)).toEqual(['80', true]);
    expect(bar(130)).toEqual(['100', true]);
    expect(bar(-5)).toEqual(['0', false]);
    expect(bar(Number.NaN)).toEqual(['0', false]);
    expect(bar(10, { tone: 'attention' })).toEqual(['10', true]);
    expect(bar(95, { tone: 'muted' })).toEqual(['95', false]);
    const attributes = tag(show(ProgressBar, { value: 1, label: 'Week' }));
    expect([attributes.role, attributes['aria-label'], attributes['aria-valuemax']]).toEqual([
      'meter',
      'Week',
      '100',
    ]);
  });

  it('a line is a separator; one with words is text', () => {
    expect(tag(show(Divider, {})).role).toBe('separator');
    expect(tag(show(Divider, { vertical: true }))['aria-orientation']).toBe('vertical');
    const words = show(Divider, { label: 'Continued in Claude Personal, 19:42' });
    expect(tag(words).role).toBeUndefined();
    expect(text(words)).toBe('Continued in Claude Personal, 19:42');
  });

  it('code in a sentence adds no space of its own', () => {
    const children = createRawSnippet(() => ({ render: () => '<b>size_for</b>' }));
    expect(show(CodeText, { children })).toMatch(
      /<code[^>]*>(?:<!--[^>]*-->)*<b>size_for<\/b>(?:<!--[^>]*-->)*<\/code>/,
    );
  });

  it('a tooltip is also the description of its element, unless it is off', () => {
    const props: Record<string, unknown>[] = [];
    const children = createRawSnippet((args: () => { props: Record<string, unknown> }) => {
      props.push(args().props);
      return { render: () => '<i></i>' };
    });
    show(Tip, { text: '25 Nov 2026', keys: ['Ctrl', 'K'], side: 'top', children });
    show(Tip, { text: '25 Nov 2026', off: true, children });
    show(Tip, { text: '', children });
    expect(props).toEqual([
      {
        'data-tip': '25 Nov 2026',
        'data-tip-keys': 'Ctrl\nK',
        'data-tip-side': 'top',
        'aria-description': '25 Nov 2026',
      },
      {},
      {},
    ]);
  });
});

describe('icons', () => {
  const NOT_MARKS = new Set(['RawIcon', 'FileTypeIcon', 'ICON_SIZES']);
  it.each(Object.entries(icons).filter(([name]) => !NOT_MARKS.has(name)))(
    '%s is drawn and is decoration',
    (name, icon) => {
      const html = show(icon as Component, { size: 17, class: 'shrink-0' });
      const attributes = tag(html);
      expect([attributes.width, attributes.height], name).toEqual(['17', '17']);
      expect(attributes['aria-hidden'], name).toBe('true');
      expect(attributes.class, name).toMatch(/(?:lucide-icon|ui-icon)/);
      expect(attributes.class, name).toContain('shrink-0');
      expect(html, name).toMatch(/<(?:path|circle|rect|line|polyline|polygon|ellipse)\b/);
    },
  );

  it('of the window and its parts are drawn in the caption line, each at the size of its box', () => {
    const caption = [
      [icons.WindowMin, 10],
      [icons.WindowMax, 10],
      [icons.WindowRestore, 10],
      [icons.WindowClose, 10],
      [icons.BottomPanel, 16],
      [icons.SideBar, 16],
    ] as const;
    for (const [icon, box] of caption) {
      const attributes = tag(show(icon as Component, {}));
      expect([attributes.width, attributes.viewBox, attributes.class]).toEqual([
        String(box),
        `0 0 ${box} ${box}`,
        'ui-icon ui-caption',
      ]);
    }
  });

  it('of a file type is its picture, as decoration, once the icons are in', async () => {
    await vi.waitFor(() => expect(fileIcons()).not.toBeNull());
    const html = show(icons.FileTypeIcon, { name: 'main.rs', size: 16, class: 'opacity-50' });
    expect(tag(html)).toMatchObject({
      src: '/file-icons/rust.svg',
      alt: '',
      width: '16',
      height: '16',
      'aria-hidden': 'true',
      'data-file-icon': 'rust',
    });
    expect(tag(html).class).toContain('opacity-50');
  });

  it('the product mark is three faces, named by the word beside it', () => {
    const html = show(BrandMark, { size: 46 });
    expect(tag(html)['aria-hidden']).toBe('true');
    expect(html.match(/<polygon/g)).toHaveLength(3);
    // Its box is the slab's own: no room of the icon's tile beside it.
    expect(tag(html)).toMatchObject({ viewBox: '16 3 32 58', height: '46' });
    expect(Number(tag(html).width)).toBeCloseTo((46 * 32) / 58, 5);
  });
});

describe('an avatar in its ring', () => {
  const avatar = createRawSnippet(() => ({ render: () => '<b>P</b>' }));
  const ring = (state: string) => show(AvatarRing, { state, children: avatar });

  it('stands alone at rest, and is decoration that its tab names', () => {
    const html = ring('none');
    expect(tag(html)).toMatchObject({ 'data-ring': 'none', 'aria-hidden': 'true' });
    expect(html).not.toContain('<svg');
    expect(html).toContain('<b>P</b>');
  });

  it('draws every state about the avatar’s centre, in the same box', () => {
    for (const state of ['working', 'needsYou', 'failed']) {
      const html = ring(state);
      expect(tag(html).class, state).toContain('size-6');
      const circles = [...html.matchAll(/<circle([^>]*)>/g)].map((m) => m[1] ?? '');
      expect(circles.length, state).toBeGreaterThan(0);
      for (const circle of circles) expect(circle, state).toMatch(/cx="12" cy="12" r="10.75"/);
      // Not Tailwind's `ring`, which would draw a box about it.
      expect(html, state).not.toMatch(/class="ring\b/);
    }
    expect(ring('working').match(/<circle/g)).toHaveLength(2);
    expect(ring('needsYou').match(/<circle/g)).toHaveLength(1);
  });
});
