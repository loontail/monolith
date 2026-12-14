<script module lang="ts">
  // The card of an archive operation (the app's ArchiveCard), as it stands in the corner of where it
  // writes: while it runs (how far, with Stop; stopping), how it ended (with Undo, or Open for a new
  // archive; with what was replaced, renamed and left out), how it failed or was stopped, and what
  // Undo took back.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import ArchiveCard from '$lib/components/files/ArchiveCard.svelte';
  import type { ArchiveDone } from '$lib/ipc/bindings';
  import type { Card } from '$lib/workspace/archiveOps.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const PLACE = { kind: 'files', base: 'C:\\src\\atlas' } as const;
  const DONE: ArchiveDone = {
    op: 7,
    files: 16,
    replaced: 0,
    renamed: 0,
    skipped: [],
    skippedCount: 0,
    top: ['source'],
    bytes: 4_200_000,
    undo: 'full',
    complete: true,
  };
  const running: Extract<Card, { kind: 'running' }> = {
    kind: 'running',
    what: 'extract',
    target: 'docs',
    place: PLACE,
    op: 7,
    done: 9,
    total: 16,
    bytes: 0,
    totalBytes: 0,
    name: 'src/session.rs',
    stopping: false,
  };
  const CARDS: readonly (readonly [string, Card])[] = [
    ['Running', running],
    ['Running, by bytes', { ...running, total: 0, done: 0, bytes: 1_800_000, totalBytes: 4_200_000 }],
    ['Stopping', { ...running, stopping: true }],
    ['Extracted', { kind: 'done', what: 'extract', target: 'docs', place: PLACE, done: DONE, size: null }],
    [
      'Extracted, some left out',
      {
        kind: 'done',
        what: 'extract',
        target: 'docs',
        place: PLACE,
        done: {
          ...DONE,
          replaced: 2,
          renamed: 1,
          skipped: [
            { path: '../evil.dll', why: 'unsafePath' },
            { path: 'secret/keys.txt', why: 'encrypted' },
          ],
          skippedCount: 2,
        },
        size: null,
      },
    ],
    [
      'Compressed',
      {
        kind: 'done',
        what: 'create',
        target: 'crates',
        place: PLACE,
        done: { ...DONE, top: ['crates/runtime.zip'] },
        size: 1_250_000,
      },
    ],
    [
      'Added',
      {
        kind: 'done',
        what: 'add',
        target: 'source.zip',
        place: PLACE,
        done: { ...DONE, files: 1 },
        size: null,
      },
    ],
    [
      'Password set',
      {
        kind: 'done',
        what: 'lock',
        target: 'source.zip',
        place: PLACE,
        done: { ...DONE, undo: 'none' },
        size: null,
      },
    ],
    ['Failed', { kind: 'failed', what: 'extract', target: 'docs', place: PLACE, code: 'denied' }],
    ['Stopped', { kind: 'failed', what: 'extract', target: 'docs', place: PLACE, code: 'stopped' }],
    [
      'Undone',
      { kind: 'undone', what: 'extract', place: PLACE, undone: { removed: 16, restored: 2, kept: 1 } },
    ],
  ];

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ArchiveCard',
    component: ArchiveCard,
    args: { card: CARDS[3]?.[1], onopen: fn() },
    argTypes: { card: { control: 'object' } },
  });
</script>

<Story name="Playground" />

<Story name="Every card" asChild>
  <Rows>
    {#each CARDS as [name, card] (name)}
      <Row {name}>
        <div style:width="320px"><ArchiveCard {card} onopen={() => {}} /></div>
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="Long names" asChild>
  <div style:width="260px">
    <ArchiveCard
      card={{
        ...running,
        target: 'packages/design-system/stories/app/files/fixtures/with-a-very-long-name',
        name: 'packages/design-system/stories/app/files/fixtures/with-a-very-long-name/file.json',
      }}
    />
  </div>
</Story>
