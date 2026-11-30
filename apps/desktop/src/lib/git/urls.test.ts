// Where a repository's pages open.

import { describe, expect, it } from 'vitest';
import type { RemoteView } from './api';
import { newPullUrl, pageOnHost } from './urls';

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

describe('the page that starts a pull request', () => {
  const remote = (kind: RemoteView['kind'], web: string | null): RemoteView => ({
    name: 'origin',
    address: 'git@host:o/r.git',
    pushAddress: null,
    host: 'host',
    kind,
    hostId: null,
    web,
  });

  it("is the host's own page for the branch, its name encoded", () => {
    expect(newPullUrl(remote('github', 'https://github.com/o/r'), 'task/git hunks')).toBe(
      'https://github.com/o/r/compare/task/git%20hunks?expand=1',
    );
    expect(newPullUrl(remote('gitlab', 'https://gitlab.com/o/r'), 'task/x')).toBe(
      'https://gitlab.com/o/r/-/merge_requests/new?merge_request%5Bsource_branch%5D=task%2Fx',
    );
    expect(newPullUrl(remote('bitbucket', 'https://bitbucket.org/o/r'), 'fix')).toBe(
      'https://bitbucket.org/o/r/pull-requests/new?source=fix',
    );
  });

  it("is not known for other hosts, or without the repository's page", () => {
    expect(newPullUrl(remote('gitea', 'https://git.example.com/o/r'), 'fix')).toBeNull();
    expect(newPullUrl(remote('github', null), 'fix')).toBeNull();
  });
});
