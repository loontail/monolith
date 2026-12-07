// DEV ONLY. The mock world's paths on the OS it pretends to be. The areas write their paths as
// Windows has them (C:\src\atlas, C:\Users\<user>\AppData\Local\Monolith-dev\…, claude.exe); a
// world of a Mac (`os-mac`, or a Mac's webview) or of Linux has them as that system does: every
// answer and event of a port the mocks put in place is turned so on its way to the page, and every
// path the page sends is turned back on its way in, so the areas keep their own tables. A port of
// a Windows world is left as it is.

import type { Os } from '$lib/platform';

/** Windows' places and the other system's, the longest first where one holds another. */
type Places = readonly (readonly [windows: string, posix: string])[];

const MAC: Places = [
  ['C:\\Users\\<user>\\AppData\\Local\\', '/Users/<user>/Library/Application Support/'],
  ['C:\\Users\\<user>\\AppData\\Roaming\\npm\\', '/opt/homebrew/bin/'],
  [
    'C:\\Users\\<user>\\.rustup\\toolchains\\stable-x86_64-pc-windows-msvc',
    '/Users/<user>/.rustup/toolchains/stable-aarch64-apple-darwin',
  ],
  ['C:\\Users\\<user>', '/Users/<user>'],
  ['C:\\Program Files\\Git\\cmd\\git.exe', '/usr/bin/git'],
  ['C:\\Program Files\\Git\\usr\\bin\\ssh.exe', '/usr/bin/ssh'],
  ['C:\\Program Files\\Git\\usr\\bin\\gpg.exe', '/opt/homebrew/bin/gpg'],
  [
    'C:\\Program Files\\Git\\mingw64\\bin\\git-credential-manager.exe',
    '/usr/local/share/gcm-core/git-credential-manager',
  ],
  ['C:\\Program Files\\GitHub CLI\\gh.exe', '/opt/homebrew/bin/gh'],
  // Where managed settings are on a Mac.
  ['C:\\Program Files\\ClaudeCode', '/Library/Application Support/ClaudeCode'],
  ['C:\\Program Files\\Monolith', '/Applications/Monolith.app/Contents/Resources'],
  ['C:\\src', '/Users/<user>/src'],
  ['C:\\work', '/Users/<user>/work'],
  ['C:\\tools', '/Users/<user>/tools'],
];

const LINUX: Places = [
  ['C:\\Users\\<user>\\AppData\\Local\\', '/home/<user>/.local/share/'],
  ['C:\\Users\\<user>\\AppData\\Roaming\\npm\\', '/usr/local/bin/'],
  [
    'C:\\Users\\<user>\\.rustup\\toolchains\\stable-x86_64-pc-windows-msvc',
    '/home/<user>/.rustup/toolchains/stable-x86_64-unknown-linux-gnu',
  ],
  ['C:\\Users\\<user>', '/home/<user>'],
  ['C:\\Program Files\\Git\\cmd\\git.exe', '/usr/bin/git'],
  ['C:\\Program Files\\Git\\usr\\bin\\ssh.exe', '/usr/bin/ssh'],
  ['C:\\Program Files\\Git\\usr\\bin\\gpg.exe', '/usr/bin/gpg'],
  [
    'C:\\Program Files\\Git\\mingw64\\bin\\git-credential-manager.exe',
    '/usr/local/bin/git-credential-manager',
  ],
  ['C:\\Program Files\\GitHub CLI\\gh.exe', '/usr/bin/gh'],
  ['C:\\Program Files\\ClaudeCode', '/etc/claude-code'],
  ['C:\\Program Files\\Monolith', '/usr/share/monolith'],
  ['C:\\src', '/home/<user>/src'],
  ['C:\\work', '/home/<user>/work'],
  ['C:\\tools', '/home/<user>/tools'],
];

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
/**
 * What runs on in a path after its place: no space, quote, `<>|*?`, comma, `;` or `)`, but a
 * placeholder's `<id>`.
 */
const REST = '(?:[^\\s"\'`<>|*?,;)]|<\\w+>)*';
/** `path` is in the place `at` (its own, or one of its files), with `sep` between names. */
const inPlace = (path: string, at: string, sep: string): boolean =>
  path.startsWith(at) && (at.endsWith(sep) || path.length === at.length || path[at.length] === sep);

/** Turns paths of the mock world's Windows into `os`'s and back. */
export interface PathTurns {
  /** Windows' paths in a text as `os` has them. */
  out(text: string): string;
  /** `os`'s paths in a text as Windows has them. */
  into(text: string): string;
}

export function pathTurns(os: Os): PathTurns {
  const places = os === 'linux' ? LINUX : MAC;
  const byWindows = [...places].sort((a, b) => b[0].length - a[0].length);
  const byPosix = [...places].sort((a, b) => b[1].length - a[1].length);
  // A file URI of a drive's path (`file:///C:/src/…`), or a path of a drive with either slash; not
  // a URL's scheme (`https://`).
  const windows = new RegExp(
    `(file:///)?(?<!\\w)(?:${byWindows.map(([w]) => escape(w).replaceAll('\\\\', '[\\\\/]')).join('|')}|[A-Za-z]:[\\\\/])${REST}`,
    'gu',
  );
  // A path the other system has, not inside a URI or another path.
  const posix = new RegExp(`(?<![\\w/:.])(?:${byPosix.map(([, p]) => escape(p)).join('|')})${REST}`, 'gu');
  return {
    out: (text) =>
      text.includes(':')
        ? text.replace(windows, (found: string, uri: string | undefined) => {
            const path = (uri ? found.slice(uri.length) : found).replaceAll('/', '\\');
            const place = byWindows.find(([w]) => inPlace(path, w, '\\'));
            const rest = place ? path.slice(place[0].length) : path.slice(2);
            const turned = `${place ? place[1] : ''}${rest.replaceAll('\\', '/')}`;
            // A program of its own place keeps its name; another loses Windows' ending.
            const named =
              place && /\.exe$/iu.test(place[0]) ? turned : turned.replace(/\.(?:exe|cmd)$/iu, '');
            return uri ? `file://${named}` : named;
          })
        : text,
    into: (text) =>
      text.includes('/')
        ? text.replace(posix, (found: string) => {
            const place = byPosix.find(([, p]) => inPlace(found, p, '/'));
            return place ? `${place[0]}${found.slice(place[1].length).replaceAll('/', '\\')}` : found;
          })
        : text,
  };
}

/** A plain object: data to turn, not something with a behaviour of its own (a Map, bytes). */
const plain = (v: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * `port` as a port of `os`: what its functions answer (a promise's value too) and what they hand to
 * the page's callbacks has `os`'s paths, what the page hands them Windows'. Its nested parts (a
 * runtime's `sessions`) likewise. A Windows world's port is `port` itself.
 */
export function onOs<T>(port: T, os: Os): T {
  if (os === 'windows') return port;
  const turns = pathTurns(os);
  const deep = (v: unknown, turn: (s: string) => string): unknown => {
    if (typeof v === 'string') return turn(v);
    if (typeof v === 'function') return call(v as (...args: unknown[]) => unknown, undefined);
    if (Array.isArray(v)) return v.map((x) => deep(x, turn));
    if (v !== null && typeof v === 'object' && plain(v))
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, turn)]));
    return v;
  };
  const out = (v: unknown): unknown => deep(v, turns.out);
  /** What the page hands in: its callbacks get what the world sends them turned out. */
  const into = (v: unknown): unknown =>
    typeof v === 'function'
      ? (...args: unknown[]) => (v as (...a: unknown[]) => unknown)(...args.map(out))
      : deep(v, turns.into);
  function call(f: (...args: unknown[]) => unknown, self: unknown): (...args: unknown[]) => unknown {
    return (...args) => {
      const answer = Reflect.apply(f, self, args.map(into));
      return answer instanceof Promise ? answer.then(out) : out(answer);
    };
  }
  const wrap = (target: object): object =>
    new Proxy(target, {
      get(t, key) {
        const value: unknown = Reflect.get(t, key);
        const own = Object.getOwnPropertyDescriptor(t, key);
        if (own && !own.configurable && !own.writable) return value;
        if (typeof value === 'function') return call(value as (...args: unknown[]) => unknown, t);
        // A part of the port (a runtime's `sessions`): its functions likewise.
        if (value !== null && typeof value === 'object' && !Array.isArray(value) && plain(value))
          return wrap(value);
        return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : out(value);
      },
    });
  return (
    typeof port === 'function'
      ? call(port as (...args: unknown[]) => unknown, undefined)
      : wrap(port as object)
  ) as T;
}
