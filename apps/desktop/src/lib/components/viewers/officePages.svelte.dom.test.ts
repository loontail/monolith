// The pages LibreOffice made of an office file (files-editor.md 2.11): they are of one version. A
// new version on disk goes back to the outline and gives the converted copy back; converting the
// new one is the user's next click, never the app's.

import { flushSync } from 'svelte';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FsStat, RootInfo } from '$lib/ipc/bindings';
import { targetId } from '$lib/layout/strip';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { previewTabs } from '$lib/workspace/previewTabs';
import { OfficePages } from './officePages.svelte';
import type { ViewerProps } from './types';

const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
const ROOT = { id: 'r1', kind: 'project', path: 'C:\\proj', readOnly: false } as unknown as RootInfo;

const stat = (tag: string): FsStat =>
  ({
    isDir: false,
    kind: 'document',
    size: 10,
    mtimeMs: 1,
    version: { size: 10, mtimeMs: 1, tag, sha256: null },
  }) as unknown as FsStat;

let converts = 0;
let discarded: string[] = [];
/** Runs while LibreOffice converts (the file may change meanwhile). */
let during: () => void = () => undefined;
let path = '';
const target = () => ({ scope: { kind: 'project' as const, id: 'p1' }, base: 'C:\\proj', path });

beforeEach(() => {
  converts = 0;
  discarded = [];
  during = () => undefined;
  // A tab of its own for each test: what a tab keeps outlives its viewer.
  path = `plan-${Math.random().toString(36).slice(2)}.docx`;
  useWorkspace({
    ...workspaceBindings,
    officeStatus: async () => ok({ installed: true }),
    officeConvert: async () => {
      converts++;
      during();
      return ok({ ...ROOT, id: `pdf${converts}` });
    },
    officeDiscard: async (id: string) => {
      discarded.push(id);
      return ok(null);
    },
    fsStat: async () => ok([{ stat: stat('pdf'), error: null }]),
  } as unknown as WorkspaceApi);
});

/** A viewer's office pages over props that change as the file does. */
function viewer(tag: string) {
  let props = $state.raw<ViewerProps>({
    root: ROOT,
    target: target(),
    stat: stat(tag),
    viewer: 'document',
    visible: true,
  });
  let office: OfficePages | null = null;
  const stop = $effect.root(() => {
    office = new OfficePages(() => props);
  });
  return {
    get office() {
      return office as unknown as OfficePages;
    },
    changed(next: string) {
      props = { ...props, stat: stat(next) };
      flushSync();
    },
    stop,
  };
}

describe('office pages', () => {
  it('go back to the outline when the file changes, and convert again only on a click', async () => {
    const v = viewer('v1');
    await v.office.convert();
    expect(v.office.pages?.root.id).toBe('pdf1');

    // The same version: the pages stay.
    v.changed('v1');
    expect(v.office.pages?.root.id).toBe('pdf1');

    v.changed('v2');
    expect(v.office.pages).toBeNull();
    expect(discarded).toEqual(['pdf1']);
    expect(converts).toBe(1);
    v.stop();
  });

  it('are not shown when the file changed while LibreOffice read it', async () => {
    const v = viewer('v1');
    during = () => v.changed('v2');
    await v.office.convert();
    expect(v.office.pages).toBeNull();
    expect(discarded).toEqual(['pdf1']);
    v.stop();
  });

  it('a tab that shows again finds the pages of the same version, not those of an old one', async () => {
    const first = viewer('v1');
    await first.office.convert();
    first.stop();
    const again = viewer('v1');
    expect(again.office.pages?.root.id).toBe('pdf1');
    again.stop();

    const later = viewer('v2');
    expect(later.office.pages).toBeNull();
    expect(discarded).toEqual(['pdf1']);
    expect(previewTabs.get(targetId('file', target()), 'pdf')).toBeNull();
    later.stop();
  });
});
