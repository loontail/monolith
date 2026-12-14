<script module lang="ts">
  // FieldToggle: a switch inside a field (match case, whole words, regular expression). Drawn as the
  // code font's letters or as an icon; two sizes (`md` in a field of 26, `sm` in one of 24); on or
  // off in each state (under the pointer, pressed, the keys' focus, off); `tint` beside ghosts.
  import { defineMeta } from '@storybook/svelte-vite';
  import FieldToggle from '../../../src/FieldToggle.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { CaseSensitive, ChevronDown, ChevronUp, Regex, WholeWord } from '../../../src/icons';
  import Input from '../../../src/Input.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const FORCES = [
    { name: 'rest', force: undefined },
    { name: 'hover', force: 'hover' },
    { name: 'pressed', force: 'hover active' },
    { name: 'focus', force: 'focus-visible' },
  ] as const;

  const { Story } = defineMeta({
    title: 'Kit/Fields/FieldToggle',
    component: FieldToggle,
    args: { label: 'Match case', text: 'Aa', keys: ['Alt', 'C'], pressed: false, size: 'md' },
    argTypes: {
      size: { control: 'inline-radio', options: ['md', 'sm'] },
      pressed: { control: 'boolean' },
      tint: { control: 'boolean' },
      disabled: { control: 'boolean' },
      icon: { control: false },
      keys: { control: 'object' },
    },
  });
</script>

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="On" args={{ pressed: true }} />

<!-- Off and on, in every state, as they stand in a field: 2 px into its 4. -->
<Story name="States" asChild>
  <Rows>
    {#each [false, true] as pressed (pressed)}
      <Row name={pressed ? 'on' : 'off'}>
        <span class="flex items-center gap-1 rounded-md border border-line-strong p-[3px] surface-card">
          {#each FORCES as state (state.name)}
            <FieldToggle
              label="Match case"
              text="Aa"
              {pressed}
              onchange={() => undefined}
              data-force={state.force}
            />
          {/each}
          <FieldToggle label="Match case" text="Aa" {pressed} onchange={() => undefined} disabled />
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Letters or icons, in both sizes; `sm` in a field of 24 (Find over the Git graph). -->
<Story name="Signs and sizes" asChild>
  <Rows>
    <Row name="md, letters">
      <FieldToggle label="Match case" text="Aa" pressed onchange={() => undefined} />
      <FieldToggle label="Whole words" text="ab" />
      <FieldToggle label="Regular expression" text=".*" />
    </Row>
    <Row name="md, icons">
      <FieldToggle label="Match case" icon={CaseSensitive} pressed onchange={() => undefined} />
      <FieldToggle label="Whole words" icon={WholeWord} />
      <FieldToggle label="Regular expression" icon={Regex} />
    </Row>
    <Row name="sm in a row field">
      <Input size="row" class="w-[260px]" aria-label="Find in the graph" value="resize">
        {#snippet trailing()}
          <FieldToggle size="sm" label="Match case" icon={CaseSensitive} pressed onchange={() => undefined} />
          <FieldToggle size="sm" label="Regular expression" icon={Regex} />
        {/snippet}
      </Input>
    </Row>
  </Rows>
</Story>

<!-- Beside ghost buttons whose plate is the pointer's: on, the tint of the ink and its ring. -->
<Story name="Tint beside ghosts" asChild>
  <Rows>
    <Row name="tint">
      <span class="flex items-center gap-0.5">
        <FieldToggle tint label="Match case" icon={CaseSensitive} pressed onchange={() => undefined} />
        <FieldToggle tint label="Whole words" icon={WholeWord} />
        <FieldToggle tint label="Regular expression" icon={Regex} data-force="hover" />
        <IconButton label="Previous" icon={ChevronUp} size="sm" />
        <IconButton label="Next" icon={ChevronDown} size="sm" />
      </span>
    </Row>
  </Rows>
</Story>
