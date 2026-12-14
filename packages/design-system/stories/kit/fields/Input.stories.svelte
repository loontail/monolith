<script module lang="ts">
  // Input: a line of text to type. Its sizes (md, sm, xs, row), without a box (`bare`, in a strip
  // that is the field; `bare="line"`, among other controls), in the code font, with what leads and
  // trails it; and its states: empty, under the pointer, the focus the pointer put there and the
  // keys', wrong, off, only to read; long words, narrow widths.
  import { defineMeta } from '@storybook/svelte-vite';
  import { Globe, Search } from '../../../src/icons';
  import Input from '../../../src/Input.svelte';
  import type { InputProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SIZES = ['md', 'sm', 'xs', 'row'] as const satisfies readonly NonNullable<InputProps['size']>[];
  const LONG =
    'C:\\Users\\<user>\\source\\repos\\a-project-whose-path-is-much-longer-than-its-field\\src\\lib';

  const { Story } = defineMeta({
    title: 'Kit/Fields/Input',
    component: Input,
    args: {
      'aria-label': 'Name',
      value: 'Claude Side',
      placeholder: 'A name',
      size: 'md',
      class: 'w-[240px]',
    },
    argTypes: {
      size: { control: 'inline-radio', options: SIZES },
      bare: { control: 'inline-radio', options: [false, true, 'line'] },
      mono: { control: 'boolean' },
      invalid: { control: 'boolean' },
      disabled: { control: 'boolean' },
      readonly: { control: 'boolean' },
      placeholder: { control: 'text' },
      leading: { control: false },
      trailing: { control: false },
      ref: { control: false },
    },
  });
</script>

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="Empty" args={{ value: '', placeholder: 'gitlab.com' }} />

<Story name="Wrong" args={{ value: 'not an address', invalid: true }} />

<Story name="Off" args={{ value: 'Set by your organization', disabled: true }} />

<!-- Every size, at rest and in each state the pointer can put it in. The focus a click put there is
     its border a little brighter. -->
<Story name="Sizes and states" asChild>
  <Rows>
    {#each SIZES as size (size)}
      <Row name={size}>
        <Input {size} class="w-[150px]" aria-label="Rest" value="Rest" />
        <Input {size} class="w-[150px]" aria-label="Empty" placeholder="Empty" />
        <Input {size} class="w-[150px]" aria-label="Hover" value="Hover" data-force="hover" />
        <Input {size} class="w-[150px]" aria-label="Focus" value="Focus" data-force="focus" />
        <Input {size} class="w-[150px]" aria-label="Wrong" value="Wrong" invalid />
        <Input
          {size}
          class="w-[150px]"
          aria-label="Wrong, focus"
          value="Wrong, focus"
          invalid
          data-force="focus"
        />
        <Input {size} class="w-[150px]" aria-label="Off" value="Off" disabled />
        <Input {size} class="w-[150px]" aria-label="Only to read" value="Only to read" readonly />
      </Row>
    {/each}
  </Rows>
</Story>

<!-- The keys' focus is the ring's colour; with the keys a wrong field keeps its border and the ring
     stands round it. -->
<Story name="Keys' focus" asChild>
  <Rows>
    <Row name="keys">
      <Input class="w-[180px]" aria-label="Keys" value="Focus" data-force="focus focus-visible" />
      <Input
        class="w-[180px]"
        aria-label="Keys, wrong"
        value="not an address"
        invalid
        data-force="focus focus-visible"
      />
      <Input
        size="xs"
        class="w-[160px]"
        aria-label="Keys, xs"
        value="resize.rs"
        data-force="focus focus-visible"
      />
    </Row>
  </Rows>
</Story>

<!-- Without a box: in a strip that is the field and shows its focus, and among other controls,
     the focus a line under the text. -->
<Story name="Bare" asChild>
  <Rows>
    <Row name="bare">
      <span
        class="flex h-control-md w-[220px] items-center rounded-md border border-line px-2.5 focus-within:border-edge-focus keys:focus-within:border-focus"
      >
        <Input bare aria-label="Find in page" placeholder="Find in page" />
      </span>
      <span
        class="flex h-control-md w-[220px] items-center rounded-md border border-line px-2.5 focus-within:border-edge-focus keys:focus-within:border-focus"
        data-force="focus-within"
      >
        <Input bare aria-label="Find, focus" value="resize" />
      </span>
    </Row>
    <Row name="line">
      <Input bare="line" class="w-[220px]" aria-label="Instead" placeholder="or say what to do instead" />
      <Input
        bare="line"
        class="w-[220px]"
        aria-label="Instead, focus"
        value="Run the tests first"
        data-force="focus"
      />
    </Row>
  </Rows>
</Story>

<!-- On frost (the field of a popup's list, `frost`): the placeholder in the secondary tone, which
     reads over whatever is under the popup; beside it the faintest, as a boxed field off frost has
     it. A field with no box always has the secondary one. -->
<Story name="On frost" asChild>
  <Rows>
    <Row name="boxed">
      <span class="rounded-pop border border-line-strong surface-card p-2 frost-plate">
        <Input frost class="w-[220px]" aria-label="Find an author" placeholder="On frost: secondary" />
      </span>
      <span class="rounded-pop border border-line-strong surface-card p-2 frost-plate">
        <Input
          class="w-[220px]"
          aria-label="Find an author, not frost"
          placeholder="Off frost: the faintest"
        />
      </span>
    </Row>
    <Row name="no box">
      <span
        class="flex h-control-md w-[220px] items-center rounded-pop border border-line-strong surface-card px-2.5 frost-plate"
      >
        <Input bare aria-label="Find in the list" placeholder="No box: secondary always" />
      </span>
    </Row>
  </Rows>
</Story>

<!-- The code font, and what leads and trails the words: an icon as far from them as a row's. -->
<Story name="Code, leading and trailing" asChild>
  <Rows>
    <Row name="mono">
      <Input mono class="w-[240px]" aria-label="Remote" value="git@gitlab.com:atlas/core.git" />
    </Row>
    <Row name="leading">
      <Input class="w-[240px]" aria-label="Address" value="localhost:5173">
        {#snippet leading()}<Globe size={16} class="shrink-0 text-muted" />{/snippet}
      </Input>
      <Input size="sm" class="w-[200px]" aria-label="Filter" placeholder="Filter">
        {#snippet leading()}<Search size={14} class="shrink-0 text-muted" />{/snippet}
      </Input>
    </Row>
    <Row name="trailing">
      <Input class="w-[240px]" aria-label="Address, web" value="localhost:5173">
        {#snippet leading()}<Globe size={16} class="shrink-0 text-muted" />{/snippet}
        {#snippet trailing()}<span class="text-label text-muted">Web</span>{/snippet}
      </Input>
    </Row>
  </Rows>
</Story>

<!-- Words longer than the field scroll inside it; narrow widths keep the field whole. -->
<Story name="Long words and narrow widths" asChild>
  <Rows>
    <Row name="long">
      <Input class="w-[280px]" aria-label="Path" value={LONG} />
      <Input mono class="w-[280px]" aria-label="Path, code" value={LONG} />
    </Row>
    <Row name="narrow">
      <Input class="w-[96px]" aria-label="Narrow" value="Claude Side" />
      <Input size="xs" class="w-[72px]" aria-label="Narrow, xs" value="resize.rs" />
      <Input class="w-[96px]" aria-label="Narrow, trailing" value="5173">
        {#snippet trailing()}<span class="text-label text-muted">Port</span>{/snippet}
      </Input>
    </Row>
  </Rows>
</Story>
