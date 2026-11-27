// Where a repository's pages open (docs/design/redesign/git.md 6.13).

import { describe, expect, it } from 'vitest';
import { pageOnHost } from './urls';

describe("a pull request's page", () => {
  it("opens in Monolith's browser when it is an https page of its remote's host", () => {
    const on = (url: string, host: string | null) => pageOnHost(url, { host });
    expect(on('https://github.com/sreed/atlas/pull/57', 'github.com')).toBe(true);
    expect(on('https://GitHub.com/sreed/atlas/pull/57', 'github.com')).toBe(true);
    expect(on('https://git.example.com/o/r/pulls/5', 'git.example.com:2222')).toBe(true);
  });

  it('goes through the link dialog anywhere else', () => {
    const on = (url: string, host: string | null) => pageOnHost(url, { host });
    expect(on('http://github.com/sreed/atlas/pull/57', 'github.com')).toBe(false);
    expect(on('https://github.com.example.org/pull/57', 'github.com')).toBe(false);
    expect(on('https://sam:secret@github.com/sreed/atlas/pull/57', 'github.com')).toBe(false);
    expect(on('https://dev.azure.com/acme/web/_git/site/pullrequest/5', 'acme.visualstudio.com')).toBe(false);
    expect(on('https://github.com/sreed/atlas/pull/57', null)).toBe(false);
    expect(on('', 'github.com')).toBe(false);
    expect(on('javascript:alert(1)', 'github.com')).toBe(false);
  });
});
