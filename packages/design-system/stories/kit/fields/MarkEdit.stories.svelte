<script module lang="ts">
  // MarkEdit: a mark that can be changed where it stands. `pen`: a round pencil at its corner (a
  // page's head); `cover`: the mark is the button, the pencil over it on hover and focus (a row).
  // Either opens the icon editor in a popover; Done keeps the look, Cancel and Escape leave it. Each
  // kind of mark, each variant, its states, open; and the look kept after Done.
  import { defineMeta } from '@storybook/svelte-vite';
  import { IDENTITY_COLORS, type MarkLook } from '../../../src/base/identity';
  import MarkOf from '../../../src/icon-editor/MarkOf.svelte';
  import type { IconEditorProps } from '../../../src/icon-editor/types';
  import MarkEdit from '../../../src/MarkEdit.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const colour = (i: number): string => IDENTITY_COLORS[i]?.value ?? '#677181';
  const PROJECT: MarkLook = { glyph: 'initial', emoji: null, letters: null, color: colour(8) };
  const ACCOUNT: MarkLook = { glyph: 'briefcase', emoji: null, letters: null, color: colour(14) };
  const BROWSER: MarkLook = { glyph: 'initial', emoji: 'rocket', letters: null, color: colour(3) };
  const USED = [{ color: colour(3), name: 'lighthouse' }];

  type Editor = Omit<IconEditorProps, 'oncancel' | 'ondraft' | 'flat'>;
  const editorOf = (kind: Editor['kind'], name: string, made: string, value: MarkLook): Editor => ({
    kind,
    name,
    made,
    value,
    used: USED,
    onsave: () => null,
  });

  /** What Done kept, for the story that keeps it. */
  const done = $state<{ look: MarkLook }>({ look: PROJECT });

  const { Story } = defineMeta({
    title: 'Kit/Fields/MarkEdit',
    component: MarkEdit,
    render: template,
    args: {
      label: 'Change the icon of atlas',
      variant: 'pen',
      open: false,
      disabled: false,
      editor: editorOf('project', 'atlas', 'AT', PROJECT),
    },
    argTypes: {
      variant: { control: 'inline-radio', options: ['pen', 'cover'] },
      open: { control: 'boolean' },
      disabled: { control: 'boolean' },
      editor: { control: 'object' },
    },
  });
</script>

{#snippet project(look: MarkLook, size: 26 | 44)}
  <MarkOf kind="project" {look} name="atlas" made="AT" {size} />
{/snippet}

{#snippet template(args: {
  label: string;
  variant?: 'pen' | 'cover';
  open?: boolean;
  disabled?: boolean;
  editor: Editor;
})}
  <MarkEdit {...args}>
    {#snippet mark()}{@render project(args.editor.value, args.variant === 'cover' ? 26 : 44)}{/snippet}
  </MarkEdit>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Open: the editor in its popover under the pencil. -->
<Story name="Pen, open" args={{ open: true }} />

<Story name="Cover, open" args={{ variant: 'cover', open: true }} />

<!-- Each variant at rest, under the pointer, with the keys' focus, open, off. -->
<Story name="States" asChild>
  <Rows>
    <Row name="pen">
      {#each [{}, { 'data-force': 'hover', 'data-force-on': 'button' }, { 'data-force': 'focus-visible', 'data-force-on': 'button' }, { disabled: true }] as state, i (i)}
        <MarkEdit
          label="Change the icon of atlas"
          editor={editorOf('project', 'atlas', 'AT', PROJECT)}
          {...state}
        >
          {#snippet mark()}{@render project(PROJECT, 44)}{/snippet}
        </MarkEdit>
      {/each}
    </Row>
    <Row name="cover">
      {#each [{}, { 'data-force': 'hover', 'data-force-on': 'button' }, { 'data-force': 'focus-visible', 'data-force-on': 'button' }, { disabled: true }] as state, i (i)}
        <MarkEdit
          variant="cover"
          label="Change the icon of atlas"
          editor={editorOf('project', 'atlas', 'AT', PROJECT)}
          {...state}
        >
          {#snippet mark()}{@render project(PROJECT, 26)}{/snippet}
        </MarkEdit>
      {/each}
    </Row>
  </Rows>
</Story>

<!-- On each kind of mark: an AI account's circle, a browser profile's square, a project's. -->
<Story name="Each kind" asChild>
  <Rows>
    <Row name="account">
      <MarkEdit label="Change the icon of Work" editor={editorOf('account', 'Work', 'W', ACCOUNT)}>
        {#snippet mark()}
          <MarkOf kind="account" look={ACCOUNT} name="Work" made="W" size={44} />
        {/snippet}
      </MarkEdit>
    </Row>
    <Row name="browser profile">
      <MarkEdit
        variant="cover"
        label="Change the icon of Testing"
        editor={editorOf('browser', 'Testing', 'T', BROWSER)}
      >
        {#snippet mark()}
          <MarkOf kind="browser" look={BROWSER} name="Testing" made="T" size={26} />
        {/snippet}
      </MarkEdit>
    </Row>
    <Row name="project">
      <MarkEdit label="Change the icon of atlas" editor={editorOf('project', 'atlas', 'AT', PROJECT)}>
        {#snippet mark()}{@render project(PROJECT, 44)}{/snippet}
      </MarkEdit>
    </Row>
  </Rows>
</Story>

<!-- Done keeps the look: the mark shows what was chosen. -->
<Story name="Keeps the look" asChild>
  <MarkEdit
    label="Change the icon of atlas"
    editor={{
      ...editorOf('project', 'atlas', 'AT', done.look),
      onsave: (look) => {
        done.look = look;
        return null;
      },
    }}
  >
    {#snippet mark()}{@render project(done.look, 44)}{/snippet}
  </MarkEdit>
</Story>
