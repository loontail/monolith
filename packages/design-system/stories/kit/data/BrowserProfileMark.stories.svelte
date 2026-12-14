<script module lang="ts">
  // BrowserProfileMark: a browser profile, a place as a project is, so the same rounded square on the
  // pastel tile of its colour, with the first letter of its name, the one or two letters the user
  // typed, the sign or the emoji they chose. `alone`: no name stands beside it, the mark says it.
  import { defineMeta } from '@storybook/svelte-vite';
  import { MARK_GLYPHS, RING_COLORS } from '../../../src/base/identity';
  import BrowserProfileMark from '../../../src/BrowserProfileMark.svelte';
  import type { BrowserProfileMarkProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { MISSING_EMOJI, SURFACES } from './samples';

  const SIZES = [16, 18, 20, 24, 26, 28, 40, 44] as const satisfies readonly NonNullable<
    BrowserProfileMarkProps['size']
  >[];
  const colour = (i: number): string => RING_COLORS[i % RING_COLORS.length] ?? '#8457c9';
  const NAMES = ['Default', 'Work', 'Open source', 'Мой', '王明', '', 'i', 'q'];

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/BrowserProfileMark',
    component: BrowserProfileMark,
    args: { label: 'Personal', color: colour(0), size: 28, alone: true },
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

<Story name="Sizes" asChild>
  <Rows>
    <Row name="letter">
      {#each SIZES as size, i (size)}<BrowserProfileMark label="Personal" color={colour(i)} {size} />{/each}
    </Row>
    <Row name="sign">
      {#each SIZES as size, i (size)}<BrowserProfileMark
          label="Personal"
          glyph="globe"
          color={colour(i)}
          {size}
        />{/each}
    </Row>
    <Row name="emoji">
      {#each SIZES as size, i (size)}<BrowserProfileMark
          label="Personal"
          emoji="fox"
          color={colour(i)}
          {size}
        />{/each}
    </Row>
    <Row name="two letters">
      {#each SIZES as size, i (size)}<BrowserProfileMark
          label="Personal"
          letters="pw"
          color={colour(i)}
          {size}
        />{/each}
    </Row>
  </Rows>
</Story>

<!-- Names of every kind (none, one letter, other scripts), every colour, and one that is none. -->
<Story name="Names and colours" asChild>
  <Rows>
    <Row name="names">
      {#each RING_COLORS as color, i (color)}<BrowserProfileMark
          label={NAMES[i] ?? '?'}
          {color}
          size={24}
        />{/each}
    </Row>
    <Row name="alone">
      <BrowserProfileMark label="Work" color={colour(1)} size={18} alone />
      <BrowserProfileMark label="A colour that is none" color="nonsense" size={24} alone />
    </Row>
    <Row name="emoji fails">
      <BrowserProfileMark label="Personal" emoji={MISSING_EMOJI} color={colour(2)} size={28} />
    </Row>
    {#each SURFACES as surface (surface.name)}
      <Row name="on {surface.name}">
        <span class="flex items-center gap-2 rounded-sm p-2 text-label {surface.cls}">
          <BrowserProfileMark label="Work" color={colour(1)} size={20} />Work
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="Signs" asChild>
  <Rows>
    <Row name="24 px">
      {#each MARK_GLYPHS.slice(0, 32) as glyph, i (glyph)}
        <BrowserProfileMark label="Personal" {glyph} color={colour(i)} size={24} />
      {/each}
    </Row>
    <Row name="16 px">
      {#each MARK_GLYPHS.slice(0, 32) as glyph, i (glyph)}
        <BrowserProfileMark label="Personal" {glyph} color={colour(i)} size={16} />
      {/each}
    </Row>
  </Rows>
</Story>
