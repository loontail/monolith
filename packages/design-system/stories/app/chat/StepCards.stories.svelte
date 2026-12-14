<script module lang="ts">
  // What an opened step shows under its line (chat/rows/cards): a Read's excerpt with the file's own
  // line numbers, a PDF read, a tool's pictures, the links an MCP tool returned, a checklist, a
  // command's output with its addresses, and the chips of what a shell call did in Git. The pictures
  // are the dev mocks' (their thumbnails by hash); the rest is drawn from what it is given.
  import { defineMeta } from '@storybook/svelte-vite';
  import type { GitChip, ReadFacts, ResourceLink } from '$lib/chat/cards';
  import type { ImageRef } from '$lib/chat/events/attachments';
  import GitChips from '$lib/components/chat/rows/cards/GitChips.svelte';
  import ImageStrip from '$lib/components/chat/rows/cards/ImageStrip.svelte';
  import OutputText from '$lib/components/chat/rows/cards/OutputText.svelte';
  import PdfCard from '$lib/components/chat/rows/cards/PdfCard.svelte';
  import ReadCard from '$lib/components/chat/rows/cards/ReadCard.svelte';
  import ResourceLinks from '$lib/components/chat/rows/cards/ResourceLinks.svelte';
  import TodoItems from '$lib/components/chat/rows/cards/TodoItems.svelte';
  import { SENT_HASH, SHOT_HASH } from '$lib/dev/mocks/attachments';

  const { Story } = defineMeta({
    title: 'App/Chat/StepCards',
    component: ReadCard,
    parameters: { mocks: 'demo,images', start: false },
  });

  const facts = (over: Partial<ReadFacts>): ReadFacts => ({
    type: 'text',
    path: 'C:\\src\\monolith\\crates\\monolith-pty\\src\\session.rs',
    start: 118,
    lines: 14,
    total: 412,
    capped: false,
    width: null,
    height: null,
    bytes: null,
    mediaType: null,
    pages: null,
    firstPage: null,
    cells: null,
    ...over,
  });

  const EXCERPT = [
    '    /// The size the pseudo console gets: never more than the host takes.',
    '    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {',
    '        let (cols, rows) = size_for(cols, rows);',
    '        if self.size == (cols, rows) {',
    '            return Ok(());',
    '        }',
    '        self.master.resize(PtySize { cols, rows, ..Default::default() })?;',
    '        self.size = (cols, rows);',
    '        Ok(())',
    '    }',
    '',
    '    pub fn size(&self) -> (u16, u16) {',
    '        self.size',
    '    }',
  ]
    // As the CLI's Read returns them: each line after its number and an arrow, from line 118.
    .map((line, i) => `${String(118 + i).padStart(6)}→${line}`)
    .join('\n');

  const picture = (hash: string, width = 640, height = 400): ImageRef => ({
    sessionId: 'm1',
    hash,
    mediaType: 'image/png',
    width,
    height,
  });

  const CHIPS: GitChip[] = [
    { kind: 'commit', sha: '3f9c2a1', branch: 'fix/resize-clamp', amend: false },
    { kind: 'commit', sha: '9be04d7', branch: null, amend: true },
    { kind: 'push', branch: 'fix/resize-clamp' },
    { kind: 'branch', ref: 'fix/resize-clamp', action: 'created' },
    { kind: 'pr', number: 142, action: 'opened', url: 'https://github.com/example-org/monolith/pull/142' },
  ];

  const LINKS: ResourceLink[] = [
    {
      name: 'screenshot.png',
      title: 'The header as the dev server shows it',
      uri: 'file:///C:/src/monolith/screenshot.png',
      mimeType: 'image/png',
      size: 48_213,
      path: 'C:\\src\\monolith\\screenshot.png',
      href: null,
    },
    {
      name: 'issue-57',
      title: 'Resize flicker in the login console',
      uri: 'https://example.com/issues/57',
      mimeType: 'text/html',
      size: null,
      path: null,
      href: 'https://example.com/issues/57',
    },
    {
      name: 'a-report-with-a-very-long-name-that-has-to-be-cut-somewhere-before-the-end.json',
      title: null,
      uri: 'memo://reports/a-report-with-a-very-long-name-that-has-to-be-cut-somewhere-before-the-end.json',
      mimeType: 'application/json',
      size: 1_204_331,
      path: null,
      href: null,
    },
  ];

  const TODOS = {
    todos: [
      {
        id: '1',
        content: 'Clamp the size in size_for',
        activeForm: 'Clamping the size',
        status: 'completed',
      },
      {
        id: '2',
        content: 'Keep the last size for a replay',
        activeForm: 'Keeping the last size',
        status: 'in_progress',
      },
      { id: '3', content: 'Cover it with a test', activeForm: 'Covering it with a test', status: 'pending' },
      {
        id: '4',
        content:
          'Check the two other callers (terminal_resize and the login console) pass sizes through size_for too',
        activeForm: 'Checking the other callers',
        status: 'pending',
      },
    ],
  };

  const OUTPUT = [
    '   Compiling monolith-pty v0.1.0 (C:\\src\\monolith\\crates\\monolith-pty)',
    '    Finished `test` profile [unoptimized + debuginfo] target(s) in 4.21s',
    '     Running unittests src/lib.rs',
    '',
    'running 3 tests',
    'test session::tests::resize_clamps ... ok',
    'test session::tests::resize_keeps_last ... ok',
    'test session::tests::replay_starts_at_width ... ok',
    '',
    'test result: ok. 3 passed; 0 failed; finished in 0.02s',
    'Docs: https://docs.rs/portable-pty/latest/portable_pty/',
  ].join('\n');
</script>

<Story name="A Read's excerpt" asChild>
  <div class="mx-auto max-w-chat">
    <ReadCard text={EXCERPT} facts={facts({})} path={facts({}).path ?? ''} />
  </div>
</Story>

<Story name="A Read cut at its cap" asChild>
  <div class="mx-auto max-w-chat">
    <ReadCard text={EXCERPT} facts={facts({ capped: true, total: 9_120 })} path={facts({}).path ?? ''} />
  </div>
</Story>

<Story name="A PDF read" asChild>
  <div class="mx-auto max-w-chat">
    <PdfCard
      facts={facts({
        type: 'pdf',
        path: 'C:\\src\\monolith\\docs\\conpty.pdf',
        bytes: 1_840_221,
        pages: 12,
        firstPage: 1,
      })}
      path="C:\src\monolith\docs\conpty.pdf"
      images={[]}
    />
    <PdfCard
      facts={facts({
        type: 'parts',
        path: 'C:\\src\\monolith\\docs\\conpty.pdf',
        bytes: 1_840_221,
        pages: 2,
        firstPage: 4,
      })}
      path="C:\src\monolith\docs\conpty.pdf"
      images={[picture(SHOT_HASH), picture(SENT_HASH)]}
    />
  </div>
</Story>

<Story name="A tool's pictures" asChild>
  <div class="mx-auto grid max-w-chat gap-4">
    <ImageStrip images={[picture(SHOT_HASH)]} />
    <ImageStrip images={[picture(SHOT_HASH), picture(SENT_HASH), picture('ab'.repeat(32))]} page={3} />
  </div>
</Story>

<Story name="Links a tool returned" asChild>
  <div class="mx-auto max-w-chat"><ResourceLinks links={LINKS} /></div>
</Story>

<Story name="A checklist" asChild>
  <div class="mx-auto max-w-chat"><TodoItems input={TODOS} /></div>
</Story>

<Story name="A command's output" asChild>
  <pre class="mx-auto max-w-chat font-mono text-code whitespace-pre-wrap"><OutputText text={OUTPUT} /></pre>
</Story>

<Story name="Git chips" asChild>
  <div class="mx-auto grid max-w-chat gap-3">
    <div><GitChips chips={CHIPS} /></div>
    <div class="max-w-state"><GitChips chips={CHIPS} /></div>
  </div>
</Story>
