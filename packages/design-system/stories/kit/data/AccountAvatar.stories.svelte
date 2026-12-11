<script module lang="ts">
  // AccountAvatar: an AI account, a circle on the pastel tile of its colour with its first letter,
  // the one or two letters the user typed, the sign or the emoji they chose. At every size; with a
  // `label` it is read out, without one it is decoration. A colour that is none falls back.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS, GLYPH_GROUPS, MARK_GLYPHS } from '../../../src/base/identity';
  import type { AccountAvatarProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { MISSING_EMOJI, PAIRS, SURFACES } from './samples';

  const SIZES = [16, 18, 20, 22, 24, 26, 28, 34, 40, 44] as const satisfies readonly NonNullable<
    AccountAvatarProps['size']
  >[];
  const colour = (i: number): string => AVATAR_COLORS[i % AVATAR_COLORS.length] ?? '#8457c9';

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/AccountAvatar',
    component: AccountAvatar,
    args: { letter: 'P', color: colour(0), size: 34, label: 'Personal' },
    argTypes: {
      size: { control: 'select', options: SIZES },
      color: { control: 'color' },
      glyph: { control: 'select', options: [null, ...MARK_GLYPHS] },
      emoji: { control: 'text' },
      letters: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<!-- Every size: its letter, a sign, an emoji. -->
<Story name="Sizes" asChild>
  <Rows>
    <Row name="letter">
      {#each SIZES as size, i (size)}<AccountAvatar letter="P" color={colour(i)} {size} />{/each}
    </Row>
    <Row name="sign">
      {#each SIZES as size, i (size)}<AccountAvatar
          letter="P"
          glyph="rocket"
          color={colour(i)}
          {size}
        />{/each}
    </Row>
    <Row name="emoji">
      {#each SIZES as size, i (size)}<AccountAvatar letter="P" emoji="fox" color={colour(i)} {size} />{/each}
    </Row>
    <Row name="two letters">
      {#each SIZES as size, i (size)}<AccountAvatar letter="P" letters="sr" color={colour(i)} {size} />{/each}
    </Row>
  </Rows>
</Story>

<!-- The accounts' colours in order, and a colour that is none. -->
<Story name="Colours" asChild>
  <Rows>
    <Row name="accounts">
      {#each AVATAR_COLORS as color, i (color)}<AccountAvatar
          letter={'PWOTMISL'[i] ?? 'P'}
          {color}
          size={28}
        />{/each}
    </Row>
    <Row name="not a colour">
      <AccountAvatar letter="?" color="nonsense" size={28} label="A colour that is none" />
      <AccountAvatar letter="X" color="" size={28} />
    </Row>
    {#each SURFACES as surface (surface.name)}
      <Row name="on {surface.name}">
        <span class="flex items-center gap-2 rounded-sm p-2 {surface.cls}">
          {#each AVATAR_COLORS.slice(0, 4) as color (color)}<AccountAvatar
              letter="W"
              {color}
              size={20}
            />{/each}
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Letters of every width and script: one under 26 px, two from it. -->
<Story name="Letters" asChild>
  <Rows>
    {#each [20, 28, 44] as const as size (size)}
      <Row name="{size} px">
        {#each PAIRS as pair, i (pair)}<AccountAvatar
            letter={pair}
            letters={pair}
            color={colour(i)}
            {size}
          />{/each}
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Every sign the editor offers, by its group, at 26 and at 16. -->
<Story name="Signs" asChild>
  <Rows>
    {#each GLYPH_GROUPS as group (group.id)}
      <Row name={group.id}>
        {#each group.glyphs as glyph, i (glyph)}
          <span title={glyph}><AccountAvatar letter="P" {glyph} color={colour(i)} size={26} /></span>
        {/each}
      </Row>
    {/each}
    <Row name="16 px">
      {#each MARK_GLYPHS.slice(0, 24) as glyph, i (glyph)}<AccountAvatar
          letter="P"
          {glyph}
          color={colour(i)}
          size={16}
        />{/each}
    </Row>
  </Rows>
</Story>

<!-- Emoji at every size, with a skin tone, and one whose picture does not load: its letter stands. -->
<Story name="Emoji" asChild>
  <Rows>
    <Row name="emoji">
      {#each ['fox', 'rocket', 'waving_hand-medium', 'sparkles', 'cat'] as emoji, i (emoji)}
        <AccountAvatar letter="P" {emoji} color={colour(i)} size={34} />
      {/each}
    </Row>
    <Row name="fails to load">
      <AccountAvatar letter="P" emoji={MISSING_EMOJI} color={colour(2)} size={34} />
      <AccountAvatar letter="P" emoji="../not-an-id" color={colour(3)} size={34} />
    </Row>
  </Rows>
</Story>
