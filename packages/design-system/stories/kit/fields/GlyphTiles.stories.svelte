<script module lang="ts">
  // GlyphTiles: the signs an AI account or a browser profile can show, each drawn on its mark, in
  // rows of eight; or pictures with their names under them (as a Git profile's), one that cannot be
  // chosen saying why. Round marks (accounts) and square ones; tiles of 34 and 42; chosen, under the
  // pointer, the keys' focus; long names.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS, IDENTITY_COLORS, MARK_GLYPHS } from '../../../src/base/identity';
  import GlyphTiles from '../../../src/GlyphTiles.svelte';
  import MarkOf from '../../../src/icon-editor/MarkOf.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const ACCOUNT = AVATAR_COLORS[1] ?? '#677181';
  const BROWSER = IDENTITY_COLORS[3]?.value ?? '#677181';
  const SIGNS = MARK_GLYPHS.slice(0, 24).map((value) => ({ value, label: value }));
  const COLOURS = IDENTITY_COLORS.slice(0, 8).map((c) => ({ value: c.value, label: c.id, caption: c.id }));
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Fields/GlyphTiles',
    component: GlyphTiles,
    render: template,
    args: { label: 'Icon', items: SIGNS, value: 'briefcase', round: true, tile: 34 },
    argTypes: {
      tile: { control: 'inline-radio', options: [34, 42] },
      round: { control: 'boolean' },
      items: { control: 'object' },
      value: { control: 'text' },
    },
  });
</script>

{#snippet account(glyph: string)}<AccountAvatar letter="W" {glyph} color={ACCOUNT} size={26} />{/snippet}
{#snippet browser(glyph: string)}
  <MarkOf
    kind="browser"
    look={{ glyph, emoji: null, letters: null, color: BROWSER }}
    name="Testing"
    made="T"
    size={26}
  />
{/snippet}
{#snippet colour(value: string)}<AccountAvatar letter="S" color={value} size={34} />{/snippet}
{#snippet picture(value: string)}
  <AccountAvatar
    letter={value === 'work' ? 'W' : 'P'}
    color={AVATAR_COLORS[value === 'work' ? 1 : 2] ?? ''}
    size={34}
  />
{/snippet}

{#snippet template(args: {
  label: string;
  items: { value: string; label: string }[];
  value?: string;
  round?: boolean;
  tile?: 34 | 42;
})}
  <GlyphTiles {...args} mark={account} />
{/snippet}

<!-- The props as the controls set them: an account's signs, round. -->
<Story name="Playground" />

<!-- A browser profile's signs on its square. -->
<Story name="Square marks" asChild>
  <GlyphTiles label="Icon" items={SIGNS} value="flask" mark={browser} onchange={keep} />
</Story>

<!-- Pictures named under each, as a Git profile's: one that cannot be chosen says why. -->
<Story name="Named pictures" asChild>
  <Rows>
    <Row name="from accounts">
      <GlyphTiles
        label="From your accounts"
        value="work"
        round
        tile={42}
        mark={picture}
        onchange={keep}
        items={[
          { value: 'work', label: 'Work', caption: 'Work' },
          {
            value: 'personal',
            label: 'Personal',
            caption: 'Personal',
            why: 'Sign in again to use its picture',
          },
        ]}
      />
    </Row>
    <Row name="made">
      <GlyphTiles
        label="Made"
        items={COLOURS}
        value={COLOURS[2]?.value}
        round
        tile={42}
        mark={colour}
        onchange={keep}
      />
    </Row>
  </Rows>
</Story>

<!-- A tile chosen, under the pointer, pressed, the keys' focus. -->
<Story name="States" asChild>
  <Rows>
    {#each [{ name: 'hover', force: 'hover' }, { name: 'pressed', force: 'hover active' }, { name: 'focus', force: 'focus-visible' }] as state (state.name)}
      <Row name={state.name}>
        <GlyphTiles
          label={state.name}
          items={SIGNS.slice(0, 8)}
          value="initial"
          round
          mark={account}
          onchange={keep}
          data-force={state.force}
          data-force-on="[role='radio']:nth-child(3)"
        />
      </Row>
    {/each}
    <Row name="nothing chosen">
      <GlyphTiles label="Nothing" items={SIGNS.slice(0, 8)} round mark={account} onchange={keep} />
    </Row>
  </Rows>
</Story>

<!-- Names longer than a tile are cut under it, their whole in the tooltip. -->
<Story name="Long names" asChild>
  <GlyphTiles
    label="Long"
    value="a"
    round
    tile={42}
    mark={colour}
    onchange={keep}
    items={[
      { value: 'a', label: 'The colour of the western office', caption: 'The colour of the western office' },
      { value: IDENTITY_COLORS[9]?.value ?? 'b', label: 'Short', caption: 'Short' },
    ]}
  />
</Story>
