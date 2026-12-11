<script module lang="ts">
  // SearchField: a field that finds. Its sizes (a panel's, an island's head, a popover's, Search's
  // first row, a popover list's top line), its glyph where a list's icons stand (`lead`, `inset`,
  // `gap`), the clear button while there is something to clear, `FieldToggle`s after it; and its
  // states: empty, the focus the pointer put there and the keys', busy, wrong, off, only to read.
  import { defineMeta } from '@storybook/svelte-vite';
  import FieldToggle from '../../../src/FieldToggle.svelte';
  import { CaseSensitive, Regex, WholeWord } from '../../../src/icons';
  import SearchField from '../../../src/SearchField.svelte';
  import type { SearchFieldProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SIZES = ['md', 'head', 'pop', 'bar', 'line'] as const satisfies readonly NonNullable<
    SearchFieldProps['size']
  >[];

  const { Story } = defineMeta({
    title: 'Kit/Fields/SearchField',
    component: SearchField,
    args: { placeholder: 'Find in files', value: '', size: 'md', class: 'w-[260px]' },
    argTypes: {
      size: { control: 'inline-radio', options: SIZES },
      lead: { control: 'select', options: [undefined, 14, 16, 20] },
      inset: { control: 'inline-radio', options: [8, 10] },
      gap: { control: 'inline-radio', options: [8, 10] },
      busy: { control: 'boolean' },
      invalid: { control: 'boolean' },
      disabled: { control: 'boolean' },
      readonly: { control: 'boolean' },
      toggles: { control: false },
      ref: { control: false },
    },
  });
</script>

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Something typed: the clear button stands at its end (its keys in its tooltip). -->
<Story name="With words" args={{ value: 'size_for', clearKeys: ['Esc'] }} />

<Story name="Busy" args={{ value: 'size_for', busy: true }} />

<Story name="Wrong" args={{ value: '([a-z]+', invalid: true }} />

<Story name="States" asChild>
  <Rows>
    <Row name="states">
      <SearchField class="w-[180px]" placeholder="Empty" />
      <SearchField class="w-[180px]" placeholder="Rest" value="resize" />
      <SearchField class="w-[180px]" placeholder="Focus" value="resize" data-force="focus" />
      <SearchField class="w-[180px]" placeholder="Busy" value="resize" busy />
    </Row>
    <Row name="wrong, off">
      <SearchField class="w-[180px]" placeholder="Wrong" value="([a-z]+" invalid />
      <SearchField class="w-[180px]" placeholder="Wrong, focus" value="([a-z]+" invalid data-force="focus" />
      <SearchField class="w-[180px]" placeholder="Off" value="resize" disabled />
      <SearchField class="w-[180px]" placeholder="Only to read" value="resize" readonly />
    </Row>
    <!-- Its clear button under the pointer, pressed, with the keys' focus. -->
    <Row name="clear button">
      {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
        <span class="flex" data-force={force} data-force-on="button">
          <SearchField class="w-[180px]" placeholder={force} value="resize" />
        </span>
      {/each}
    </Row>
  </Rows>
</Story>

<Story name="Keys' focus" asChild>
  <Rows>
    <Row name="keys">
      <SearchField class="w-[220px]" placeholder="Keys" value="resize" data-force="focus focus-visible" />
      <SearchField
        class="w-[220px]"
        placeholder="Keys, wrong"
        value="([a-z]+"
        invalid
        data-force="focus focus-visible"
      />
    </Row>
  </Rows>
</Story>

<!-- Each size where it stands: a panel, an island's head, a popover, Search's first row, a popover
     list's top line (its line is its head's). -->
<Story name="Sizes" asChild>
  <Rows>
    <Row name="md">
      <SearchField class="w-[260px]" placeholder="Filter" value="resize" />
    </Row>
    <Row name="head">
      <span class="flex w-[300px] justify-end rounded-lg border border-line p-1.5">
        <SearchField size="head" class="w-[200px]" placeholder="Find in the graph" />
      </span>
    </Row>
    <Row name="pop">
      <span
        class="grid w-[300px] rounded-pop border border-line-strong p-1.5 surface-card shadow-pop frost frost-pop glass:p-1 [--field:var(--ground)]"
      >
        <SearchField size="pop" placeholder="Find a file" />
      </span>
    </Row>
    <Row name="bar">
      <span class="grid w-[420px] overflow-hidden rounded-lg border border-line-strong surface-card">
        <SearchField size="bar" placeholder="Search chats, files and commands" value="resize" />
      </span>
    </Row>
    <Row name="line">
      <span class="grid w-[300px] overflow-hidden rounded-pop border border-line-strong surface-card">
        <SearchField size="line" placeholder="Find a branch" />
        <span class="border-t border-line px-2.5 py-2 text-row text-muted">main</span>
      </span>
    </Row>
  </Rows>
</Story>

<!-- Over a list: its glyph where the rows' icons stand, its words where theirs do. -->
<Story name="Over a list" asChild>
  <Rows>
    {#each [14, 16, 20] as const as lead (lead)}
      <Row name={`lead ${lead}`}>
        <span
          class="grid w-[260px] rounded-pop border border-line-strong p-1.5 surface-card [--field:var(--ground)]"
        >
          <SearchField size="pop" {lead} placeholder="Find a file" />
        </span>
      </Row>
    {/each}
    <Row name="inset 8, gap 8">
      <span
        class="grid w-[260px] rounded-pop border border-line-strong p-1.5 surface-card [--field:var(--ground)]"
      >
        <SearchField size="pop" lead={14} inset={8} gap={8} placeholder="Find a ref" />
      </span>
    </Row>
  </Rows>
</Story>

<!-- The toggles after it: letters, or icons; on and off; and the clear button before them. -->
<Story name="With toggles" asChild>
  <Rows>
    <Row name="letters">
      <SearchField class="w-[320px]" placeholder="Find" value="resize">
        {#snippet toggles()}
          <FieldToggle label="Match case" text="Aa" keys={['Alt', 'C']} pressed onchange={() => undefined} />
          <FieldToggle label="Whole words" text="ab" keys={['Alt', 'W']} />
          <FieldToggle label="Regular expression" text=".*" keys={['Alt', 'R']} />
        {/snippet}
      </SearchField>
    </Row>
    <Row name="icons">
      <SearchField class="w-[320px]" placeholder="Find" value="">
        {#snippet toggles()}
          <FieldToggle label="Match case" icon={CaseSensitive} />
          <FieldToggle label="Whole words" icon={WholeWord} pressed onchange={() => undefined} />
          <FieldToggle label="Regular expression" icon={Regex} />
        {/snippet}
      </SearchField>
    </Row>
  </Rows>
</Story>

<Story name="Long words and narrow widths" asChild>
  <Rows>
    <Row name="long">
      <SearchField
        class="w-[260px]"
        placeholder="Find"
        value="a query much longer than the field it is typed in"
      />
      <SearchField class="w-[260px]" placeholder="A placeholder much longer than the field it stands in" />
    </Row>
    <Row name="narrow">
      <SearchField class="w-[110px]" placeholder="Filter" value="resize" />
      <SearchField class="w-[160px]" placeholder="Find" value="resize">
        {#snippet toggles()}
          <FieldToggle label="Match case" text="Aa" />
          <FieldToggle label="Regular expression" text=".*" />
        {/snippet}
      </SearchField>
    </Row>
  </Rows>
</Story>
