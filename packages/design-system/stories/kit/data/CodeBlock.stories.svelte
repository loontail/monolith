<script module lang="ts">
  // CodeBlock: a block of code under its language, with a copy button in its corner. Plain, or in
  // coloured runs (`runs`: the highlighter's roles, or every hidden character marked); a line wider
  // than the block scrolls sideways.
  import { defineMeta } from '@storybook/svelte-vite';
  import { visibleRuns, visibleText } from '../../../src/base/visibleText';
  import CodeBlock from '../../../src/CodeBlock.svelte';
  import type { CodeBlockProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Runs = NonNullable<CodeBlockProps['runs']>;

  const RUST = 'fn main() {\n    let name = "atlas";\n    println!("{name}: {}", 42);\n}';
  /** The same code as the highlighter gives it: one role per run. */
  const RUST_RUNS: Runs = [
    [
      { text: 'fn', cls: 'syn-keyword' },
      { text: ' ', cls: null },
      { text: 'main', cls: 'syn-function' },
      { text: '() {', cls: 'syn-punctuation' },
    ],
    [
      { text: '    ', cls: null },
      { text: 'let', cls: 'syn-keyword' },
      { text: ' name ', cls: 'syn-variable' },
      { text: '=', cls: 'syn-operator' },
      { text: ' ', cls: null },
      { text: '"atlas"', cls: 'syn-string' },
      { text: ';', cls: 'syn-punctuation' },
    ],
    [
      { text: '    ', cls: null },
      { text: 'println!', cls: 'syn-function' },
      { text: '(', cls: 'syn-punctuation' },
      { text: '"{name}: {}"', cls: 'syn-string' },
      { text: ', ', cls: 'syn-punctuation' },
      { text: '42', cls: 'syn-number' },
      { text: ');', cls: 'syn-punctuation' },
    ],
    [{ text: '}', cls: 'syn-punctuation' }],
  ];
  /** A request's JSON with a character that reads as nothing, marked where it stands. */
  const JSON_TEXT = '{\n  "command": "rm -rf build\u200b",\n  "timeout": 120000\n}';
  const LONG =
    'cargo test -p monolith-git --features fake-git-tools -- --nocapture --test-threads=1 graph::tests::a_branch_with_a_long_name';

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/CodeBlock',
    component: CodeBlock,
    render: template,
    args: { code: RUST, language: 'rust' },
    argTypes: { code: { control: 'text' }, language: { control: 'text' }, runs: { control: false } },
  });
</script>

{#snippet template(args: CodeBlockProps)}
  <div class="max-w-[520px]"><CodeBlock {...args} /></div>
{/snippet}

<Story name="Playground" />

<Story name="Highlighted" args={{ runs: RUST_RUNS }} />

<!-- Every hidden character as a marked token: the JSON of a request shown in full. -->
<Story
  name="Hidden characters"
  args={{ code: visibleText(JSON_TEXT), runs: visibleRuns(JSON_TEXT), language: 'json' }}
/>

<Story name="No language" args={{ code: 'git status --porcelain=v2', language: undefined }} />

<!-- A line wider than the block scrolls sideways; a narrow one, and the copy button's states. -->
<Story name="Long lines and narrow" asChild>
  <Rows>
    <Row name="520 px"><div class="w-[520px]"><CodeBlock code={LONG} language="shell" /></div></Row>
    <Row name="240 px">
      <div class="w-[240px]">
        <CodeBlock code={RUST} runs={RUST_RUNS} language="a-language-name-that-does-not-fit" />
      </div>
    </Row>
    {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
      <Row name="copy, {force}">
        <div class="w-[320px]">
          <CodeBlock code="pnpm install" language="shell" data-force={force} data-force-on="button" />
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<Story
  name="Many lines"
  args={{
    code: Array.from({ length: 24 }, (_, i) => `line ${i + 1}: let x${i} = ${i};`).join('\n'),
    language: 'text',
  }}
/>
