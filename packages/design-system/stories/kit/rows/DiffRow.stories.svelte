<script module lang="ts">
  // DiffRow: one row of a diff. Each kind (unchanged, added, removed, a hunk's head, a fold, a fold
  // that unfolds, a note), its gutter (both sides in one column, one side, none), a picked line, plain
  // text and code (unchanged code is not quiet), its syntax colours, the words that changed on the
  // strong tint, hidden characters drawn by `text`.
  import { defineMeta } from '@storybook/svelte-vite';
  import { changedWords } from '../../../src/base/diffWords';
  import DiffRow from '../../../src/DiffRow.svelte';
  import type { DiffLine, DiffRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';
  import { RUST, runsOf } from './diffSample';

  const OLD = '        let lines = read_lines(file, 64)?;';
  const NEW = '        let lines = read_lines(file, LIMIT)?;';
  const WORDS = changedWords(OLD, NEW);
  const DEL: DiffLine = { kind: 'del', old: 42, new: null, text: OLD };
  const ADD: DiffLine = { kind: 'add', old: null, new: 42, text: NEW };
  const FOLD: DiffLine = { kind: 'fold', from: 45, count: 120, text: '120 unchanged lines' };
  const GUTTERS = ['both', 'old', 'new', 'none'] as const;
  const FORCES = ['', 'hover', 'hover active', 'focus-visible'] as const;
  /** As DiffRows sets them: the gutter as wide as the numbers, the rows' sides a card's. */
  const LIST = 'grid py-1 [--diff-gutter:3ch] [--diff-side:var(--space-card-in)]';
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/DiffRow',
    component: DiffRow,
    render: template,
    args: { row: ADD, gutter: 'both', selected: false, code: true, changed: WORDS?.new ?? null },
    argTypes: {
      gutter: { control: 'inline-radio', options: GUTTERS },
      row: { control: 'object' },
      runs: { control: false },
      changed: { control: 'object' },
      text: { control: false },
      onunfold: { control: false },
    },
  });
</script>

{#snippet template(args: DiffRowProps)}
  <Card width={520}>
    <div class={LIST}><DiffRow {...args} /></div>
  </Card>
{/snippet}

{#snippet shown(value: string)}{value
    .replaceAll('\t', '→   ')
    .replace(/ +$/, (spaces) => '·'.repeat(spaces.length))}{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Every kind of row, as plain text and as code in its colours. -->
<Story name="Kinds" asChild>
  <Rows>
    <Row name="plain">
      <Card width={520}>
        <div class={LIST}>
          {#each RUST as row, i (i)}<DiffRow {row} />{/each}
        </div>
      </Card>
    </Row>
    <Row name="code, coloured">
      <Card width={520}>
        <div class={LIST}>
          {#each RUST as row, i (i)}<DiffRow {row} code runs={runsOf(row.text ?? '')} />{/each}
        </div>
      </Card>
    </Row>
  </Rows>
</Story>

<!-- The words that changed in a changed pair, on the strong tint; with the colours under them. -->
<Story name="Changed words" asChild>
  <Rows>
    <Row name="plain">
      <Card width={520}>
        <div class={LIST}>
          <DiffRow row={DEL} changed={WORDS?.old} />
          <DiffRow row={ADD} changed={WORDS?.new} />
        </div>
      </Card>
    </Row>
    <Row name="coloured">
      <Card width={520}>
        <div class={LIST}>
          <DiffRow row={DEL} code runs={runsOf(OLD)} changed={WORDS?.old} />
          <DiffRow row={ADD} code runs={runsOf(NEW)} changed={WORDS?.new} />
        </div>
      </Card>
    </Row>
  </Rows>
</Story>

<!-- Its numbers: both sides in one column, one side's (a half of a split diff), none. A picked line's
     cell is filled; the current one is only said (`aria-current`). -->
<Story name="Gutter and picked" asChild>
  <Rows>
    {#each GUTTERS as gutter (gutter)}
      <Row name={gutter}>
        <Card width={420}>
          <div class={LIST}>
            {#each RUST.slice(1, 6) as row, i (i)}<DiffRow {row} {gutter} />{/each}
          </div>
        </Card>
      </Row>
    {/each}
    <Row name="picked">
      <Card width={420}>
        <div class={LIST}>
          <DiffRow row={RUST[2] as DiffLine} />
          <DiffRow row={DEL} selected />
          <DiffRow row={ADD} selected current />
          <DiffRow row={RUST[7] as DiffLine} />
        </div>
      </Card>
    </Row>
  </Rows>
</Story>

<!-- A fold that unfolds: a button, under the pointer, pressed, the keys' focus; without its own words
     it says "Show more". A fold that does not unfold is words between two lines. -->
<Story name="Fold" asChild>
  <Rows>
    {#each FORCES as force (force)}
      <Row name={force || 'rest'}>
        <Card width={420}>
          <div class={LIST} data-force={force || undefined} data-force-on="button">
            <DiffRow row={FOLD} onunfold={keep} />
          </div>
        </Card>
      </Row>
    {/each}
    <Row name="own words">
      <Card width={420}>
        <div class={LIST}><DiffRow row={{ kind: 'fold', from: 1, count: 3 }} onunfold={keep} /></div>
      </Card>
    </Row>
    <Row name="no unfold">
      <Card width={420}>
        <div class={LIST}><DiffRow row={FOLD} /></div>
      </Card>
    </Row>
  </Rows>
</Story>

<!-- Hidden characters drawn by the view (`text`): a tab and the spaces at the line's end. -->
<Story name="Hidden characters" asChild>
  <Card width={420}>
    <div class={LIST}>
      <DiffRow row={{ kind: 'del', old: 7, new: null, text: '\tlet x = 1;  ' }} text={shown} />
      <DiffRow row={{ kind: 'add', old: null, new: 7, text: '    let x = 1;' }} text={shown} />
    </div>
  </Card>
</Story>
