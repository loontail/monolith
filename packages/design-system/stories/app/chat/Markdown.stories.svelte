<script module lang="ts">
  // Markdown as a chat shows it (the app's markdown/Markdown): headings, lists, quotes, tables, code
  // fences and code spans, formulas inline and on their own lines, a local picture and one that
  // stays text, long words in a narrow column, and a reply while it streams. Elements and text only:
  // nothing remote is ever asked for.
  import { defineMeta } from '@storybook/svelte-vite';
  import Blocks from '$lib/components/markdown/Blocks.svelte';
  import CodeFence from '$lib/components/markdown/CodeFence.svelte';
  import CodeSpan from '$lib/components/markdown/CodeSpan.svelte';
  import Formula from '$lib/components/markdown/Formula.svelte';
  import Inlines from '$lib/components/markdown/Inlines.svelte';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import MdImage from '$lib/components/markdown/MdImage.svelte';
  import WithImages from './WithImages.svelte';

  const { Story } = defineMeta({
    title: 'App/Chat/Markdown',
    component: Markdown,
    args: { streaming: false },
    argTypes: {
      text: { control: 'text', description: 'The Markdown' },
      streaming: { control: 'boolean', description: 'A reply that still comes: its last block is open' },
    },
  });

  const EVERYTHING = [
    '# Resize clamp',
    '',
    'The window size goes to the **pseudo console** without any limit; above *1000 columns* the host',
    'refuses it, and ~~the frame is redrawn~~ the frame is never redrawn. See `crates/monolith-pty/src/session.rs`',
    'and [the ConPTY notes](https://learn.example.com/conpty).',
    '',
    '## What changes',
    '',
    '1. `size_for` clamps to the runtime limits.',
    '2. The last size is kept, so a replay after re-attach starts at the right width.',
    '   - nested: the replay reads it once',
    '   - nested: nothing is sent on its own',
    '3. A test covers it.',
    '',
    '- [x] clamp',
    '- [ ] cover with a test',
    '',
    '> The terminal never gets more than 1000 × 500.',
    '',
    '| Limit | Columns | Rows |',
    '| :--- | ---: | ---: |',
    '| Windows | 1000 | 500 |',
    '| macOS | 1000 | 500 |',
    '',
    '```rust',
    'pub fn size_for(cols: u16, rows: u16) -> (u16, u16) {',
    '    (cols.min(MAX_COLS), rows.min(MAX_ROWS))',
    '}',
    '```',
    '',
    'The area is $w \\times h$, and the clamp keeps',
    '',
    '$$\\min(w, 1000) \\cdot \\min(h, 500) \\le 5 \\times 10^5$$',
    '',
    '---',
    '',
    'A plain fence:',
    '',
    '```',
    'cargo test -p monolith-pty resize',
    '```',
  ].join('\n');

  const PICTURES = [
    'The header as the mockup has it:',
    '',
    '![The header mockup](docs/header-mockup.png)',
    '',
    'and one the chat does not hold, which stays its words: ![The old header](docs/missing-header.png)',
    '',
    'A remote one is never fetched: ![a remote picture](https://example.com/picture.png)',
  ].join('\n');

  const LONG = [
    'A path with no room to break: `C:/Users/<user>/AppData/Local/Monolith-dev/profiles/sandbox/claude/projects/very-long-folder-name/session.jsonl`',
    '',
    'Averyveryverylongwordwithoutanyspacesthatmustwrapsomewhereinsteadofrunningoutofthecolumnandunderthepanel.',
    '',
    '| A column with a long head that runs on | Another one | A third |',
    '| --- | --- | --- |',
    '| the cells wrap or the table scrolls sideways | 2 | 3 |',
  ].join('\n');

  const STREAMING = [
    'Reading the session code now.',
    '',
    '```rust',
    'pub fn resize(&mut self, cols: u16',
  ].join('\n');
</script>

{#snippet template(args: { text?: string; streaming?: boolean })}
  <div class="mx-auto max-w-chat">
    <WithImages><Markdown {...args} /></WithImages>
  </div>
{/snippet}

<Story name="Playground" args={{ text: EVERYTHING }} {template} />

<Story name="Every block" args={{ text: EVERYTHING }} {template} />

<Story name="Pictures" args={{ text: PICTURES }} {template} />

<Story name="Long words, narrow" args={{ text: LONG }}>
  {#snippet template(args)}
    <div class="max-w-state">
      <Markdown {...args} />
    </div>
  {/snippet}
</Story>

<Story name="While it streams" args={{ text: STREAMING, streaming: true }} {template} />

<Story name="Parts" asChild>
  <div class="mx-auto grid max-w-chat gap-4">
    <p>
      A code span: <CodeSpan text="crates/monolith-pty/src/session.rs" /> and <CodeSpan text="size_for" />
    </p>
    <p>
      Inline: <Inlines
        nodes={[
          { t: 'text', text: 'plain, ' },
          { t: 'strong', children: [{ t: 'text', text: 'strong' }] },
        ]}
      />
    </p>
    <p>A formula inline: <Formula tex={'e^{i\\pi} + 1 = 0'} display={false} /></p>
    <Formula tex={'\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}'} display />
    <CodeFence lang="ts" text="const clamp = (n: number) => Math.min(n, 1000);" />
    <Blocks blocks={[{ t: 'p', children: [{ t: 'text', text: 'Blocks drawn from parsed nodes.' }] }]} caret />
    <CodeFence lang="rust" text="pub fn resize(&mut self, cols: u16" partial />
    <WithImages><MdImage href="docs/header-mockup.png" alt="The header mockup" /></WithImages>
    <MdImage href="docs/elsewhere.png" alt="A picture no view resolves" />
  </div>
</Story>
