<script module lang="ts">
  // IconEditor: the icon of an AI account, a browser profile or a project, in two steps: the sign
  // (Glyphs, Emoji or Letters, with search) and the colour (the palette's 24, those the others of its
  // kind have marked). Done keeps the draft, Cancel leaves it, Reset goes back to its letters. Each
  // kind; each tab; the colour step; Done that fails; as a part of a page (`flat`). Its steps and the
  // mark it draws are shown alone too; the grid of signs is drawn inside the sign step.
  import { defineMeta } from '@storybook/svelte-vite';
  import type { MarkLook } from '../../../src/base/identity';
  import { IDENTITY_COLORS } from '../../../src/base/identity';
  import ColorStep from '../../../src/icon-editor/ColorStep.svelte';
  import IconEditor from '../../../src/icon-editor/IconEditor.svelte';
  import MarkOf from '../../../src/icon-editor/MarkOf.svelte';
  import SignStep from '../../../src/icon-editor/SignStep.svelte';
  import type { MarkKind } from '../../../src/icon-editor/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const colour = (i: number): string => IDENTITY_COLORS[i]?.value ?? '#677181';
  const LETTERS: MarkLook = { glyph: 'initial', emoji: null, letters: null, color: colour(8) };
  const GLYPH: MarkLook = { glyph: 'rocket', emoji: null, letters: null, color: colour(14) };
  const EMOJI: MarkLook = { glyph: 'initial', emoji: 'rocket', letters: null, color: colour(3) };
  const TYPED: MarkLook = { glyph: 'initial', emoji: null, letters: 'AX', color: colour(20) };
  const USED = [
    { color: colour(3), name: 'lighthouse' },
    { color: colour(14), name: 'northwind' },
    { color: colour(14), name: 'tailspin' },
  ];
  const KINDS: { kind: MarkKind; name: string; made: string }[] = [
    { kind: 'account', name: 'Work', made: 'W' },
    { kind: 'browser', name: 'Testing', made: 'T' },
    { kind: 'project', name: 'atlas', made: 'AT' },
  ];
  const LOOKS = [
    { name: 'letters', look: LETTERS },
    { name: 'sign', look: GLYPH },
    { name: 'emoji', look: EMOJI },
    { name: 'typed letters', look: TYPED },
    { name: 'no colour', look: { ...LETTERS, color: null } },
  ];
  const SIZES = [16, 20, 24, 28, 40, 44] as const;

  const wait = (ms = 60) => new Promise((done) => setTimeout(done, ms));
  const press = async (root: HTMLElement, selector: string): Promise<void> => {
    await wait();
    root.querySelector<HTMLElement>(selector)?.click();
  };
  /** The colour step, as a press on its button opens it. */
  async function colourStep({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> {
    await press(canvasElement, '[data-step="color"]');
  }
  /** Another colour, then Done, which the owner refuses. */
  async function refused({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> {
    await press(canvasElement, '[data-step="color"]');
    await press(canvasElement, '[data-color]:not([aria-pressed="true"])');
    await press(canvasElement, '[data-editor-done]');
  }
  /** A search over the three tabs at once. */
  async function searched({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> {
    await wait();
    const field = canvasElement.querySelector<HTMLInputElement>(
      '[data-sign-search] input, input[data-sign-search]',
    );
    if (!field) return;
    field.value = 'star';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const { Story } = defineMeta({
    title: 'Kit/Fields/IconEditor',
    component: IconEditor,
    args: {
      kind: 'project',
      name: 'atlas',
      made: 'AT',
      value: LETTERS,
      used: USED,
      flat: true,
      onsave: () => null,
      oncancel: () => undefined,
    },
    argTypes: {
      kind: { control: 'inline-radio', options: ['account', 'browser', 'project'] },
      value: { control: 'object' },
      reset: { control: 'object' },
      used: { control: 'object' },
      flat: { control: 'boolean' },
    },
    parameters: {
      covers: ['src/icon-editor/SignGrid.svelte'],
    },
  });
</script>

<!-- The props as the controls set them: a project's, as a part of a page. -->
<Story name="Playground" />

<!-- Each kind, its sign tab the one its look has: an account's emoji, a browser profile's sign, a
     project's typed letters. -->
<Story name="Account, emoji" args={{ kind: 'account', name: 'Work', made: 'W', value: EMOJI }} />

<Story name="Browser profile, sign" args={{ kind: 'browser', name: 'Testing', made: 'T', value: GLYPH }} />

<Story name="Project, letters" args={{ value: TYPED }} />

<!-- In its popover (`MarkEdit`): no border of its own. -->
<Story name="In a popover" args={{ flat: false }} />

<Story
  name="Second step, the colour"
  args={{ kind: 'account', name: 'Work', made: 'W', value: GLYPH }}
  play={colourStep}
/>

<!-- The owner could not keep the look: what went wrong stands in the foot. -->
<Story
  name="Not kept"
  args={{ onsave: () => 'The icon could not be kept: the settings file is read-only' }}
  play={refused}
/>

<Story name="Search" args={{ value: GLYPH }} play={searched} />

<!-- The sign step alone, in the editor's column. -->
<Story name="SignStep" asChild>
  <Rows>
    {#each [GLYPH, TYPED] as look, i (i)}
      <Row name={i === 0 ? 'glyphs' : 'letters'}>
        <div
          class="flex h-editor-body w-icon-editor flex-col gap-2.5 rounded-lg px-3.5 pt-3 pb-2 surface-card"
        >
          <SignStep kind="project" {look} name="atlas" made="AT" onpick={() => undefined} />
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- The colour step alone: each kind's mark in every colour, the chosen one ticked, those of the
     others dotted. -->
<Story name="ColorStep" asChild>
  <Rows>
    {#each KINDS as each (each.kind)}
      <Row name={each.kind}>
        <div class="w-icon-editor rounded-lg px-3.5 py-3 surface-card">
          <ColorStep
            kind={each.kind}
            look={GLYPH}
            name={each.name}
            made={each.made}
            used={USED}
            onpick={() => undefined}
          />
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- The mark the editor draws, of each kind, in each look and size. -->
<Story name="MarkOf" asChild>
  <Rows>
    {#each KINDS as each (each.kind)}
      {#each LOOKS as look (look.name)}
        <Row name={`${each.kind}, ${look.name}`}>
          {#each SIZES as size (size)}
            <MarkOf kind={each.kind} look={look.look} name={each.name} made={each.made} {size} />
          {/each}
        </Row>
      {/each}
    {/each}
  </Rows>
</Story>
