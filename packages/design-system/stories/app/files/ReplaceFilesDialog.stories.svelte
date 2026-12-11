<script module lang="ts">
  // The one question before files of the same name are replaced (the app's ReplaceFilesDialog):
  // extracting from an archive, adding to one, or a drop in the Files tree. One file, many (the list
  // scrolls), what stays as it is, more of the question under the names, a question that only says
  // why nothing would be done, and long names.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import ReplaceFilesDialog from '$lib/components/files/ReplaceFilesDialog.svelte';

  const MANY = Array.from({ length: 40 }, (_, i) => `src/module_${String(i + 1).padStart(2, '0')}.rs`);

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ReplaceFilesDialog',
    component: ReplaceFilesDialog,
    args: {
      open: true,
      names: ['README.md'],
      count: 1,
      where: 'docs',
      note: 'The old files go to the Recycle Bin.',
      onreplace: fn(),
      oncancel: fn(),
    },
    parameters: { mocks: 'ref', start: false },
  });
</script>

<Story name="One file" />

<Story name="Many files" args={{ names: MANY.slice(0, 20), count: MANY.length, where: 'crates/runtime' }} />

<Story
  name="Some stay as they are"
  args={{
    names: ['src/main.rs', 'src/session.rs'],
    count: 2,
    kept: 'session.rs has unsaved edits, so it stays as it is.',
  }}
/>

<Story name="More of the question" asChild>
  <ReplaceFilesDialog
    open
    names={['data/zeros.bin']}
    count={1}
    where="docs"
    onreplace={() => {}}
    oncancel={() => {}}
  >
    <p class="text-label text-muted">The archive is written again whole: 4.0 GB.</p>
  </ReplaceFilesDialog>
</Story>

<Story
  name="Nothing would be done"
  args={{
    names: ['src'],
    count: 1,
    title: 'Move here?',
    confirm: 'Move',
    blocked: true,
    kept: 'src is a folder there and a file here, so it stays where it is.',
  }}
/>

<Story
  name="Long names"
  args={{
    names: ['a-file-with-a-name-far-longer-than-the-dialog-is-wide-so-that-it-has-to-be-cut-somewhere.txt'],
    count: 1,
    where: 'packages/design-system/stories/app/files/fixtures/deep/deeper',
  }}
/>
