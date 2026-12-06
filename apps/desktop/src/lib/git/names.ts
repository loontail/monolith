// Names and addresses as they are typed: what is wrong is said under
// the field. The core checks all of it again.

/** Git takes it as the name of a branch, a tag or a remote (`crates/monolith-git/src/checks.rs`). */
export function validName(name: string): boolean {
  return (
    name !== '' &&
    name.length <= 255 &&
    name !== '@' &&
    name !== 'HEAD' &&
    !/^[-/]/u.test(name) &&
    !/[/.]$/u.test(name) &&
    !/\.\.|\/\/|@\{/u.test(name) &&
    // eslint-disable-next-line no-control-regex -- they are what is refused
    !/[\u0000- \u007f-\u009f~^:?*[\\]/u.test(name) &&
    name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'))
  );
}

/** A name while it is typed: a space becomes a dash. */
export const dashed = (text: string): string => text.replace(/\s/gu, '-');

export type AddressProblem = 'notAnAddress' | 'kind' | 'secret';

/** What is wrong with the address of a repository; null: nothing, or nothing is typed. */
export function addressProblem(text: string): AddressProblem | null {
  const address = text.trim();
  if (address === '') return null;
  // eslint-disable-next-line no-control-regex -- they are what is refused
  if (address.startsWith('-') || /[\u0000-\u001f\u007f-\u009f]/u.test(address)) return 'notAnAddress';
  const url = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)(?:\/(.*))?$/iu.exec(address);
  if (url) {
    const [, scheme = '', authority = '', path = ''] = url;
    if (scheme.toLowerCase() === 'file') return null;
    if (!/^(?:https?|ssh|git\+ssh|ssh\+git)$/iu.test(scheme)) return 'kind';
    const at = authority.lastIndexOf('@');
    if (at >= 0 && authority.slice(0, at).includes(':')) return 'secret';
    const host = authority.slice(at + 1);
    return host === '' || path === '' || /^-|\s/u.test(host) ? 'notAnAddress' : null;
  }
  // `transport::address` runs a program of that name.
  return address.includes('::') && !address.startsWith('[') ? 'kind' : null;
}

/** It goes over a connection anybody can read. */
export const isPlainHttp = (address: string): boolean => /^\s*http:\/\//iu.test(address);

/** The folder a clone makes: the repository's name in its address. */
export function cloneName(address: string): string {
  const path = address.trim().replace(/[/\\]+$/u, '');
  const name = path.split(/[/\\:]/u).at(-1) ?? '';
  return name.replace(/\.git$/iu, '');
}

/**
 * A path in `folder` (`rel` by `/` or `\`), spelt as the folder is: with `/` where the folder has no
 * `\` (macOS), else with `\` (Windows).
 */
export function pathIn(folder: string, rel: string): string {
  const parts = rel.split(/[\\/]/u).filter(Boolean);
  if (parts.length === 0) return folder;
  const separator = folder.includes('/') && !folder.includes('\\') ? '/' : '\\';
  return `${folder.replace(/[\\/]+$/u, '')}${separator}${parts.join(separator)}`;
}

/** A new repository's name on a host: what the hosts take in common (`crates/monolith-hosts/src/create.rs`). */
export function validRepoName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 100 &&
    !/^[.-]/u.test(name) &&
    !/\.git$/iu.test(name) &&
    /^[A-Za-z0-9._-]+$/u.test(name)
  );
}
