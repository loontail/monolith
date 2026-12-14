<script module lang="ts">
  // InlineInput: a name renamed in place. It is drawn as the text it stands for (its font, size,
  // weight and colour inherited) and takes the focus as it comes, the whole name selected. In a
  // page's title, a row's name and a tab's; wrong, off; a name longer than its place. Each story
  // shows one, as the app shows one at a time.
  import { defineMeta } from '@storybook/svelte-vite';
  import InlineInput from '../../../src/InlineInput.svelte';
  import { Folder } from '../../../src/icons';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  /** The story's own args: the props, and the text style of the place it stands in. */
  type Args = { value: string; invalid?: boolean; disabled?: boolean; place: string };

  const PLACES = {
    'Page title': 'text-page',
    Title: 'text-title',
    Row: 'text-row',
    Label: 'text-label',
  } as const;

  const { Story } = defineMeta({
    title: 'Kit/Fields/InlineInput',
    component: InlineInput,
    render: template,
    args: { value: 'Claude Personal', invalid: false, disabled: false, place: 'Page title' },
    argTypes: {
      place: {
        control: 'inline-radio',
        options: Object.keys(PLACES),
        description: 'The text style of where the name stands.',
      },
    },
  });
</script>

{#snippet template({ place, ...args }: Args)}
  <div class={['flex w-[280px]', PLACES[place as keyof typeof PLACES]]}>
    <InlineInput aria-label="Name" {...args} />
  </div>
{/snippet}

<!-- The props as the controls set them: the whole name selected, as it comes. -->
<Story name="Playground" />

<!-- A name that cannot be used: the text in the error colour (the reason stands beside it). -->
<Story name="Wrong" asChild>
  <div class="flex w-[320px] items-baseline gap-2 text-page">
    <InlineInput aria-label="Name" value="Work" invalid />
    <span class="text-label text-error">Another account has this name</span>
  </div>
</Story>

<!-- While the name is saved it cannot be changed. -->
<Story name="Saving" args={{ value: 'Claude Personal', disabled: true }} />

<!-- Where it stands: a row's name beside its icon, as far from it as the name was. -->
<Story name="In a row" asChild>
  <div class="flex h-row w-[280px] items-center gap-icon rounded-sm bg-selected px-2.5 text-row">
    <Folder size={16} class="shrink-0 text-muted" />
    <span class="flex min-w-0 flex-1"><InlineInput aria-label="Folder" value="components" /></span>
  </div>
</Story>

<!-- A name longer than its place scrolls inside it; selected, the caret at its start. -->
<Story name="Long name" asChild>
  <Rows>
    <Row name="title">
      <div class="flex w-[220px] text-page">
        <InlineInput aria-label="Name" value="A project whose name is longer than its place" />
      </div>
    </Row>
  </Rows>
</Story>

<Story name="Keys' focus" asChild>
  <div class="flex w-[280px] text-page" data-force="focus-visible" data-force-on="input">
    <InlineInput aria-label="Name" value="Claude Personal" />
  </div>
</Story>
