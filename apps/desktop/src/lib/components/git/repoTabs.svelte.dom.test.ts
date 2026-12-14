// The Git tabs of a project's repositories in a DOM: each keeps what it showed (a worktree of its
// repository) while another one is on screen, and none of them moves the project's pick, which the
// Changes panel beside a chat shows.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import { gitId } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import { cleanup, settle, show } from '@monolith/design-system/dom';
import TabOf from './GitTab.svelte';

type View = Component<Record<string, unknown>>;
const GitTab = TabOf as unknown as View;

afterEach(async () => {
  await cleanup();
  git.pick(ATLAS, git.project(ATLAS).repos[0]?.id ?? '');
});

describe('the Git tabs of a project’s repositories', () => {
  it('each show again what they showed, a worktree too, and leave the panel’s repository', async () => {
    await installDevMocks('ref,git-repos,git-worktree');
    await git.rescan(ATLAS);
    const repos = git.project(ATLAS).repos;
    const [atlas, web] = repos.filter((r) => r.kind !== 'worktree');
    const tree = repos.find((r) => r.kind === 'worktree');
    if (!atlas || !web || !tree) throw new Error('no repositories');
    git.pick(ATLAS, atlas.id);
    layout.contentWidth = 1184;
    const tabOf = (key: string, title: string) => ({
      id: gitId(ATLAS, key),
      kind: 'git',
      title,
      projectId: ATLAS,
      repo: key,
    });
    const first = $state({ tab: tabOf(atlas.key, ''), visible: true });
    const second = $state({ tab: tabOf(web.key, web.name), visible: false });
    show(GitTab, first);
    show(GitTab, second);
    await settle();
    const shown = () => [git.view(ATLAS, 'tab')?.id, git.view(ATLAS, 'panel')?.id];
    // A worktree of its repository shows in the first tab.
    git.showInTab(ATLAS, tree.id);
    await settle();
    expect(shown()).toEqual([tree.id, atlas.id]);
    // The second tab on screen shows its repository; the panel keeps the one picked.
    first.visible = false;
    second.visible = true;
    await vi.waitFor(() => expect(shown()).toEqual([web.id, atlas.id]));
    // The first again: the worktree it showed.
    second.visible = false;
    first.visible = true;
    await vi.waitFor(() => expect(shown()).toEqual([tree.id, atlas.id]));
    // Its repository picked in it: that, and so when it comes back.
    git.showInTab(ATLAS, atlas.id);
    await settle();
    first.visible = false;
    second.visible = true;
    await vi.waitFor(() => expect(shown()).toEqual([web.id, atlas.id]));
    second.visible = false;
    first.visible = true;
    await vi.waitFor(() => expect(shown()).toEqual([atlas.id, atlas.id]));
  });
});
