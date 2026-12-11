<script module lang="ts">
  // The question of a drop in the Files tree (the app's MoveDialog): "Move here?" where no file of the
  // same name is there, one file or many, into a folder or the project's top; "Replace N files?"
  // (ReplaceFilesDialog) where some are, with what stays where it is and why.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import MoveDialog from '$lib/components/files/MoveDialog.svelte';
  import type { MovePlan } from '$lib/workspace/tree';

  const plan = (paths: string[], folder: string, more: Partial<MovePlan> = {}): MovePlan => ({
    paths,
    folder,
    steps: paths.map((from) => ({ from, to: `${folder}/${from.split('/').at(-1)}`, replace: false })),
    replaced: [],
    kept: [],
    merged: [],
    tops: paths,
    ...more,
  });

  const { Story } = defineMeta({
    title: 'App/Files & viewers/MoveDialog',
    component: MoveDialog,
    args: { plan: plan(['README.md'], 'crates/bridge'), onmove: fn(), oncancel: fn() },
    argTypes: { plan: { control: 'object' } },
    parameters: { mocks: 'ref', start: false },
  });
</script>

<Story name="One file" />

<Story
  name="Many files"
  args={{ plan: plan(['README.md', 'Cargo.toml', 'docs/brief.md'], 'crates/bridge') }}
/>

<Story name="To the top" args={{ plan: plan(['crates/bridge/Cargo.toml'], '') }} />

<Story
  name="Replaces a file"
  args={{ plan: plan(['Cargo.toml'], 'crates/bridge', { replaced: ['crates/bridge/Cargo.toml'] }) }}
/>

<Story
  name="Replaces files, some stay"
  args={{
    plan: plan(['crates/pty/src', 'README.md'], 'crates/bridge', {
      replaced: ['crates/bridge/src/lib.rs', 'crates/bridge/src/main.rs', 'crates/bridge/README.md'],
      kept: ['crates/bridge/src/session.rs'],
      merged: ['crates/pty/src'],
    }),
  }}
/>

<Story
  name="Long names"
  args={{
    plan: plan(
      ['a-file-with-a-name-far-longer-than-the-dialog-is-wide-so-that-it-has-to-be-cut-somewhere.txt'],
      'packages/design-system/stories/app/files/fixtures/deep/deeper',
    ),
  }}
/>
