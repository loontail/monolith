<script module lang="ts">
  // What a drag between an archive's tree and the Files tree carries beside the pointer (the app's
  // DragLabel): the names, and what a drop there does (extract into a folder, add to an archive,
  // move inside it), or why it does nothing (a signed package, an archive that takes no files).
  import { defineMeta } from '@storybook/svelte-vite';
  import DragLabel from '$lib/components/files/DragLabel.svelte';
  import type { RootInfo } from '$lib/ipc/bindings';
  import type { Drag } from '$lib/workspace/archiveDrag.svelte';

  const ROOT: RootInfo = {
    id: 'atlas',
    kind: 'project',
    name: 'atlas',
    path: 'C:\\src\\atlas',
    readOnly: false,
    isFile: false,
    fileBase: '',
    thumbBase: '',
  };
  const FROM_ARCHIVE = {
    kind: 'archive',
    key: 'source.zip',
    root: ROOT,
    path: 'docs/previews/source.zip',
    entries: [1],
    strip: '',
    names: ['src'],
  } as const;
  const AT = { x: 40, y: 40, refused: null, over: null };

  const { Story } = defineMeta({
    title: 'App/Files & viewers/DragLabel',
    component: DragLabel,
    render: template,
    args: {
      drag: { ...AT, source: FROM_ARCHIVE, over: { kind: 'files', base: 'C:\\src\\atlas', folder: 'docs' } },
    },
    argTypes: { drag: { control: 'object' } },
  });
</script>

<!-- The label stands beside the pointer, wherever that is on the page. -->
{#snippet template(args: { drag: Drag })}
  <div style:height="120px"><DragLabel {...args} /></div>
{/snippet}

<Story name="Extract into a folder" />

<Story
  name="Add to an archive"
  args={{
    drag: {
      ...AT,
      source: {
        kind: 'files',
        root: ROOT,
        paths: ['docs/guide.md', 'README.md'],
        names: ['guide.md', 'README.md'],
      },
      over: { kind: 'archive', key: 'source.zip', folder: 'src' },
    },
  }}
/>

<Story
  name="Many names"
  args={{
    drag: {
      ...AT,
      source: {
        kind: 'files',
        root: ROOT,
        paths: ['a.rs', 'b.rs', 'c.rs', 'd.rs', 'e.rs'],
        names: ['session.rs', 'lifecycle.rs', 'replay.rs', 'resize.rs', 'conpty.rs'],
      },
      over: { kind: 'files', base: 'C:\\src\\atlas', folder: 'crates/runtime/src' },
    },
  }}
/>

<Story name="Refused: a signed package" args={{ drag: { ...AT, source: FROM_ARCHIVE, refused: 'signed' } }} />

<Story name="Refused: read-only" args={{ drag: { ...AT, source: FROM_ARCHIVE, refused: 'readOnly' } }} />

<Story name="Nowhere" args={{ drag: { ...AT, source: FROM_ARCHIVE } }} />
