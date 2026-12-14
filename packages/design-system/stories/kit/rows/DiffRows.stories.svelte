<script module lang="ts">
  // DiffRows: the rows of a small diff (a permission card, a step of the transcript). Plain text, and
  // a file with a grammar as code in its colours (`syntax`; here a stand-in for the app's grammars);
  // without numbers; a cap with "Show all"; a long diff that comes in pieces; long lines that scroll
  // sideways; folds that unfold; nothing to show.
  import { defineMeta } from '@storybook/svelte-vite';
  import DiffRows from '../../../src/DiffRows.svelte';
  import type { DiffRowsProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';
  import { LONG, PLAIN, RUST, syntax, WIDE } from './diffSample';

  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/DiffRows',
    component: DiffRows,
    render: template,
    args: { rows: RUST, label: 'Changes to session.rs', path: 'crates/runtime/src/session.rs', syntax },
    argTypes: {
      gutter: { control: 'inline-radio', options: ['both', 'none'] },
      cap: { control: { type: 'number', min: 1 } },
      path: { control: 'text' },
      rows: { control: 'object' },
      syntax: { control: false },
      text: { control: false },
      onunfold: { control: false },
    },
  });
</script>

{#snippet template(args: DiffRowsProps)}
  <Card width={560}><DiffRows {...args} /></Card>
{/snippet}

<!-- The props as the controls set them: a Rust file in its colours. -->
<Story name="Playground" />

<!-- A file with no grammar: plain text, its unchanged lines quiet. -->
<Story name="Plain text" args={{ rows: PLAIN, label: 'Changes to README.md', path: 'README.md' }} />

<!-- Code, no colours given (no `syntax`): unchanged lines quiet until colours come. -->
<Story name="No colours" args={{ syntax: undefined }} />

<Story name="No numbers" args={{ gutter: 'none' }} />

<!-- So many rows, then "Show all"; under the pointer and with the keys on it. -->
<Story name="Cap" asChild>
  <Rows>
    {#each ['', 'hover', 'focus-visible'] as force (force)}
      <Row name={force || 'rest'}>
        <Card width={480}>
          <DiffRows
            rows={LONG}
            label="A long diff"
            cap={6}
            data-force={force || undefined}
            data-force-on=":scope > button"
          />
        </Card>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- 240 rows: they come in pieces of 40 a frame, the room of those to come kept. -->
<Story name="Long" asChild>
  <Card width={480}>
    <DiffRows rows={LONG} label="A long diff" path="src/long.rs" {syntax} class="max-h-[480px]" />
  </Card>
</Story>

<!-- Lines longer than the card: the rows scroll sideways together, with their tints; in a narrow card
     the folds stay as wide as what is seen. -->
<Story name="Wide lines and narrow" asChild>
  <Rows>
    <Row name="wide lines">
      <Card width={420}><DiffRows rows={WIDE} label="Wide" path="src/message.ts" {syntax} /></Card>
    </Row>
    <Row name="260 px">
      <Card width={260}><DiffRows rows={RUST} label="Narrow" onunfold={keep} /></Card>
    </Row>
  </Rows>
</Story>

<!-- Folds that unfold: each one a button. -->
<Story name="Unfold" args={{ onunfold: keep }} />

<!-- No rows: the card holds nothing. -->
<Story name="Empty" args={{ rows: [] }} />
