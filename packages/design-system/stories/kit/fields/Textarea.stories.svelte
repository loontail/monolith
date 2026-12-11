<script module lang="ts">
  // Textarea: several lines of text to type, growing with what is in it. In its own box on the
  // field's ground, or `bare` inside a card that is the field (a commit message); a given number of
  // rows, a least and a most height, a most number of lines before it scrolls; in the code font; and
  // its states: empty, the focus the pointer put there and the keys', wrong, off, only to read.
  import { defineMeta } from '@storybook/svelte-vite';
  import Textarea from '../../../src/Textarea.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  /** A card that is the field: its edge, and its focus while the field inside has it. */
  const CARD =
    'block rounded-lg border border-line-strong px-3.5 py-[11px] surface-card focus-within:border-edge-focus keys:focus-within:border-focus';
  const MESSAGE = 'Update the README\n\nSay what the runtime limits are.';
  const LONG = Array.from(
    { length: 12 },
    (_, i) => `Line ${i + 1}: a message that keeps going past the height the field may take.`,
  ).join('\n');

  const { Story } = defineMeta({
    title: 'Kit/Fields/Textarea',
    component: Textarea,
    args: { 'aria-label': 'Reason', value: '', placeholder: 'Why not?', class: 'w-[320px]' },
    argTypes: {
      bare: { control: 'boolean' },
      mono: { control: 'boolean' },
      invalid: { control: 'boolean' },
      disabled: { control: 'boolean' },
      readonly: { control: 'boolean' },
      rows: { control: 'number' },
      minHeight: { control: 'number' },
      maxHeight: { control: 'number' },
      maxRows: { control: 'number' },
      ref: { control: false },
    },
  });
</script>

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="With words" args={{ value: MESSAGE }} />

<Story name="Wrong" args={{ value: 'Too short', invalid: true, rows: 2 }} />

<Story name="Off" args={{ value: 'Set by your organization', disabled: true, rows: 2 }} />

<!-- Each state in two rows: the focus a click put there, the wrong one's ring round its border. -->
<Story name="States" asChild>
  <Rows>
    <Row name="states">
      <span class="grid w-[150px]"><Textarea rows={2} aria-label="Rest" value="Rest" /></span>
      <span class="grid w-[150px]"><Textarea rows={2} aria-label="Empty" placeholder="Empty" /></span>
      <span class="grid w-[150px]">
        <Textarea rows={2} aria-label="Focus" value="Focus" data-force="focus" />
      </span>
      <span class="grid w-[150px]"><Textarea rows={2} aria-label="Wrong" value="Wrong" invalid /></span>
      <span class="grid w-[150px]">
        <Textarea rows={2} aria-label="Wrong, focus" value="Wrong, focus" invalid data-force="focus" />
      </span>
      <span class="grid w-[150px]"><Textarea rows={2} aria-label="Off" value="Off" disabled /></span>
      <span class="grid w-[150px]">
        <Textarea rows={2} aria-label="Only to read" value="Only to read" readonly />
      </span>
    </Row>
  </Rows>
</Story>

<Story name="Keys' focus" asChild>
  <Rows>
    <Row name="keys">
      <span class="grid w-[220px]">
        <Textarea rows={2} aria-label="Keys" value="Focus" data-force="focus focus-visible" />
      </span>
      <span class="grid w-[220px]">
        <Textarea rows={2} aria-label="Keys, wrong" value="Wrong" invalid data-force="focus focus-visible" />
      </span>
    </Row>
  </Rows>
</Story>

<!-- In a card that is the field: neither border nor ground of its own; the card's edge and focus
     (the second has it). -->
<Story name="Bare in its card" asChild>
  <Rows>
    <Row name="bare">
      <span class="grid w-[320px]">
        <span class={CARD}>
          <Textarea bare value={MESSAGE} minHeight={70} maxHeight={120} aria-label="Message" />
        </span>
      </span>
      <span class="grid w-[320px]">
        <span class={CARD} data-force="focus-within">
          <Textarea bare placeholder="Commit message" minHeight={70} aria-label="Message, focus" />
        </span>
      </span>
    </Row>
  </Rows>
</Story>

<!-- How high: a given number of rows, the least height, and growing to its most, then scrolling. -->
<Story name="Heights" asChild>
  <Rows>
    <Row name="rows 1, 3">
      <span class="grid w-[220px]"><Textarea rows={1} aria-label="One row" value="One row" /></span>
      <span class="grid w-[220px]"><Textarea rows={3} aria-label="Three rows" value="Three rows" /></span>
    </Row>
    <Row name="least 84">
      <span class="grid w-[220px]"><Textarea aria-label="Least" placeholder="Why not?" /></span>
    </Row>
    <Row name="most 120 px">
      <span class="grid w-[320px]"><Textarea maxHeight={120} aria-label="Most" value={LONG} /></span>
    </Row>
    <Row name="most 4 lines">
      <span class="grid w-[320px]"><Textarea maxRows={4} aria-label="Lines" value={LONG} /></span>
    </Row>
  </Rows>
</Story>

<Story name="Code and narrow widths" asChild>
  <Rows>
    <Row name="mono">
      <span class="grid w-[320px]">
        <Textarea mono rows={3} aria-label="Code" value={'fn main() {\n    println!("hello");\n}'} />
      </span>
    </Row>
    <Row name="narrow">
      <span class="grid w-[120px]">
        <Textarea aria-label="Narrow" value="A reason that wraps over many lines in a narrow field." />
      </span>
    </Row>
  </Rows>
</Story>
