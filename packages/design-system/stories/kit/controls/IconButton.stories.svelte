<script module lang="ts">
  // IconButton: a button with an icon and no words; its name is its tooltip and what a screen reader
  // says (`label`). Its looks, sizes and states, a toggle that is on, keys in its tooltip.
  import { defineMeta } from '@storybook/svelte-vite';
  import IconButton from '../../../src/IconButton.svelte';
  import { ArrowUp, Grid3x3, Search, SplitView, Stop, Trash2, X } from '../../../src/icons';
  import type { IconButtonProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const VARIANTS = [
    'ghost',
    'outline',
    'primary',
    'toggle',
    'switch',
    'danger',
  ] as const satisfies readonly NonNullable<IconButtonProps['variant']>[];
  const SIZES = ['xs', 'row', 'sm', 'md', 'lg', 'pop'] as const satisfies readonly NonNullable<
    IconButtonProps['size']
  >[];

  const { Story } = defineMeta({
    title: 'Kit/Controls/IconButton',
    component: IconButton,
    args: { label: 'Search', icon: Search, variant: 'ghost', size: 'md' },
    argTypes: {
      variant: { control: 'select', options: VARIANTS },
      size: { control: 'select', options: SIZES },
      icon: { control: false },
      why: { control: 'text' },
      ref: { control: false },
    },
  });
</script>

<Story name="Playground" />

<Story
  name="Primary with keys"
  args={{ label: 'Send', icon: ArrowUp, variant: 'primary', size: 'lg', keys: ['Ctrl', 'Enter'] }}
/>

<Story name="Variants and states" asChild>
  <Rows>
    {#each VARIANTS as variant (variant)}
      {@const icon =
        variant === 'danger'
          ? Trash2
          : variant === 'primary'
            ? ArrowUp
            : variant === 'outline'
              ? Stop
              : Grid3x3}
      <Row name={variant}>
        <IconButton label="Rest" {icon} {variant} />
        <IconButton label="Hover" {icon} {variant} data-force="hover" />
        <IconButton label="Pressed" {icon} {variant} data-force="hover active" />
        <IconButton label="Focus" {icon} {variant} data-force="focus-visible" />
        <IconButton label="On" {icon} {variant} active />
        <IconButton label="Off" {icon} {variant} disabled />
        <IconButton label="Off with a reason" {icon} {variant} why="Another program holds it" />
        <IconButton label="Running" {icon} {variant} busy />
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="Sizes" asChild>
  <Rows>
    {#each SIZES as size (size)}
      <Row name={size}>
        <IconButton label="Close" icon={X} {size} />
        <IconButton label="Close" icon={X} {size} data-force="hover" />
        <IconButton label="Beside the chat" icon={SplitView} {size} active />
        <IconButton label="Send" icon={ArrowUp} {size} variant="primary" />
        <IconButton label="Close" icon={X} {size} round />
      </Row>
    {/each}
  </Rows>
</Story>

<Story
  name="Off with a reason"
  args={{ label: 'Delete', icon: Trash2, variant: 'danger', why: 'The branch is checked out' }}
/>
