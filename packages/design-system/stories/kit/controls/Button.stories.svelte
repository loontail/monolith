<script module lang="ts">
  // Button: every button with words. Its looks (`variant`), its sizes, and its states: under the
  // pointer, pressed, the keys' focus, a menu open, off, off with a reason, running; with an icon, a
  // chevron, keys, a round mark, across its width; and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import Button from '../../../src/Button.svelte';
  import { Branch, Plus, Trash2 } from '../../../src/icons';
  import type { ButtonProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const VARIANTS = [
    'primary',
    'quiet',
    'ghost',
    'outline',
    'select',
    'danger',
    'softDanger',
    'ghostDanger',
    'ok',
    'words',
    'link',
  ] as const satisfies readonly NonNullable<ButtonProps['variant']>[];
  const SIZES = ['lg', 'md', 'sm', 'strip', 'head', 'chip'] as const satisfies readonly NonNullable<
    ButtonProps['size']
  >[];

  /** The story's own args: the props, and the words as text. */
  type Args = Omit<ButtonProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Controls/Button',
    component: Button,
    render: template,
    args: { label: 'Commit', variant: 'quiet', size: 'md' },
    argTypes: {
      label: { control: 'text', description: 'The words (the `children` snippet).' },
      variant: { control: 'select', options: VARIANTS },
      size: { control: 'select', options: SIZES },
      corner: { control: 'select', options: [undefined, '2xs', 'xs', 'sm', 'nested'] },
      why: { control: 'text' },
      hint: { control: 'text' },
      icon: { control: false },
      leading: { control: false },
      ref: { control: false },
    },
  });
</script>

{#snippet template({ label, ...args }: Args)}
  <Button {...args}>{label}</Button>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="Primary" args={{ variant: 'primary', label: 'Allow once', hint: 'Ctrl Enter' }} />

<Story name="Danger" args={{ variant: 'danger', label: 'Delete branch', icon: Trash2 }} />

<!-- Every look in every state: at rest, under the pointer, pressed, the keys' focus, open, off, off
     with its reason, running. -->
<Story name="Variants and states" asChild>
  <Rows>
    {#each VARIANTS as variant (variant)}
      <Row name={variant}>
        <Button {variant}>Rest</Button>
        <Button {variant} data-force="hover">Hover</Button>
        <Button {variant} data-force="hover active">Pressed</Button>
        <Button {variant} data-force="focus-visible">Focus</Button>
        <Button {variant} aria-expanded="true">Open</Button>
        <Button {variant} disabled>Off</Button>
        <Button {variant} why="Set by your organization">Why</Button>
        <Button {variant} busy>Busy</Button>
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="Sizes" asChild>
  <Rows>
    {#each SIZES as size (size)}
      <Row name={size}>
        <Button {size} variant="primary">Commit</Button>
        <Button {size} icon={Plus}>Add</Button>
        <Button {size} variant="outline" chevron>30 days</Button>
        <Button {size} variant="ghost" icon={Branch} chevron>main</Button>
        <Button {size} icon={Plus} busy>Adding</Button>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- What goes with the words: an icon, a chevron, the keys that do the same, a round mark. -->
<Story name="Icon, chevron, keys and mark" asChild>
  <Rows>
    <Row name="icon">
      <Button icon={Plus}>Add a project</Button>
      <Button variant="ghost" icon={Branch}>main</Button>
    </Row>
    <Row name="chevron">
      <Button variant="outline" chevron>30 days</Button>
      <Button variant="select" chevron>PowerShell 7</Button>
    </Row>
    <Row name="keys">
      <Button variant="primary" hint="Ctrl Enter">Allow once</Button>
      <Button hint="Esc">Cancel</Button>
    </Row>
    <Row name="pill">
      <Button size="sm" chevron pill>
        {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={20} />{/snippet}
        Work <span class="font-normal text-muted">Team</span>
      </Button>
    </Row>
    <Row name="on">
      <Button variant="ghost" pressed>Wrap</Button>
      <Button variant="outline" pressed>Wrap</Button>
      <Button variant="ghost" pressed data-force="hover">Wrap, hover</Button>
    </Row>
  </Rows>
</Story>

<!-- Off with a reason: the tooltip and the description say why; a click does nothing. Running: the
     spinner stands where the icon was, or over the words, and the width stays. -->
<Story name="Off with a reason" args={{ variant: 'primary', label: 'Push', why: 'Nothing to push yet' }} />

<Story name="Running" args={{ variant: 'primary', label: 'Committing', busy: true }} />

<!-- Words that do not fit are cut with their ellipsis against them; a full one spans its box. -->
<Story name="Long words and full width" asChild>
  <Rows>
    <Row name="cut">
      <Button variant="ghost" chevron class="max-w-[160px]">
        <span class="truncate">task/a-branch-name-that-does-not-fit</span>
      </Button>
      <Button size="sm" chevron pill class="max-w-[180px]">
        {#snippet leading()}<AccountAvatar letter="P" color={AVATAR_COLORS[2]} size={20} />{/snippet}
        <span class="min-w-0 truncate">Personal account of the western office</span>
      </Button>
    </Row>
    <Row name="full">
      <span class="grid w-[280px] gap-2">
        <Button variant="primary" size="lg" full>Sign in with the browser</Button>
        <Button variant="danger" full>Stop this agent</Button>
      </span>
    </Row>
  </Rows>
</Story>
