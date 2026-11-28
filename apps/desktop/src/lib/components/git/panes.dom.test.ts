// The Git views' parts and their edges in a DOM: the Changes panel opens the Git tab of what it
// shows.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { layout } from '$lib/stores';
import { $, cleanup, click, settle, show } from '../ui/dom';
import ActionsOf from './panel/ChangesActions.svelte';

type View = Component<Record<string, unknown>>;
const ChangesActions = ActionsOf as unknown as View;

let repo: RepoState;

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
});
afterEach(cleanup);

describe('the Changes panel’s header', () => {
  it('opens the Git tab of the project, at the checkout the panel shows', async () => {
    show(ChangesActions, { context: { projectId: ATLAS, chat: null, session: null } });
    await settle();
    const button = $('[data-git-panel-open]');
    expect(button.getAttribute('aria-label')).toBe('Open in the Git tab');
    await click(button);
    await settle();
    expect([layout.active.kind, layout.active.projectId]).toEqual(['git', ATLAS]);
    expect(git.view(ATLAS, 'tab')?.id).toBe(repo.id);
  });

  it('is not there without a project', async () => {
    show(ChangesActions, { context: { projectId: null, chat: null, session: null } });
    await settle();
    expect(document.querySelector('[data-git-panel-open]')).toBeNull();
  });
});
