<script module lang="ts">
  // ProjectMark: a project, a rounded square (its corners 28 % of its side) on the pastel tile of its
  // colour, with its emoji, sign or letters; without a colour, the neutral ground of what is
  // selected. Its corner may carry the strongest mark of its chats (`badge`), on a disc of the
  // ground it stands on.
  import { defineMeta } from '@storybook/svelte-vite';
  import { GLYPH_GROUPS, IDENTITY_COLORS, MARK_GLYPHS } from '../../../src/base/identity';
  import ProjectMark from '../../../src/ProjectMark.svelte';
  import type { ProjectBadge, ProjectMarkProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { MISSING_EMOJI, PAIRS, SURFACES } from './samples';

  const SIZES = [16, 18, 20, 24, 26, 28, 32, 40, 44] as const satisfies readonly NonNullable<
    ProjectMarkProps['size']
  >[];
  const BADGES = ['working', 'needsYou', 'result', 'failed'] as const satisfies readonly ProjectBadge[];
  const colour = (i: number): string => IDENTITY_COLORS[(i * 5) % IDENTITY_COLORS.length]?.value ?? '#2f6fd0';

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/ProjectMark',
    component: ProjectMark,
    args: { glyph: 'initial', letters: 'AT', color: '#2f6fd0', size: 40, badge: null, label: 'atlas' },
    argTypes: {
      size: { control: 'select', options: SIZES },
      glyph: { control: 'select', options: MARK_GLYPHS },
      color: { control: 'color' },
      emoji: { control: 'text' },
      badge: { control: 'inline-radio', options: [null, ...BADGES] },
    },
  });
</script>

<Story name="Playground" />

<!-- Every size: letters (one under 26 px), a sign, an emoji, no colour. -->
<Story name="Sizes" asChild>
  <Rows>
    <Row name="letters">
      {#each SIZES as size, i (size)}<ProjectMark
          glyph="initial"
          letters="AT"
          color={colour(i)}
          {size}
        />{/each}
    </Row>
    <Row name="sign">
      {#each SIZES as size, i (size)}<ProjectMark glyph="map" letters="AT" color={colour(i)} {size} />{/each}
    </Row>
    <Row name="emoji">
      {#each SIZES as size, i (size)}<ProjectMark
          glyph="initial"
          letters="AT"
          emoji="rocket"
          color={colour(i)}
          {size}
        />{/each}
    </Row>
    <Row name="no colour">
      {#each SIZES as size (size)}<ProjectMark glyph="initial" letters="DS" color={null} {size} />{/each}
    </Row>
  </Rows>
</Story>

<!-- The palette's colours in order. -->
<Story name="Colours" asChild>
  <Rows>
    <Row name="palette">
      {#each IDENTITY_COLORS as color (color.id)}
        <span title={color.id}>
          <ProjectMark glyph="initial" letters={color.id.slice(0, 2)} color={color.value} size={28} />
        </span>
      {/each}
    </Row>
  </Rows>
</Story>

<!-- The marks of its chats in its corner, on every ground, at every size that carries one. -->
<Story name="Badges" asChild>
  <Rows>
    {#each SURFACES as surface (surface.name)}
      <Row name={surface.name}>
        <span class="flex items-center gap-3 rounded-sm p-2 {surface.cls}">
          {#each BADGES as badge, i (badge)}
            <ProjectMark glyph="initial" letters="AT" color={colour(i)} size={32} {badge} label={badge} />
          {/each}
          <ProjectMark glyph="rocket" letters="LL" color={colour(5)} size={20} badge="working" />
          <ProjectMark glyph="initial" letters="DS" color={null} size={24} badge="needsYou" />
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Letters of every width and script stay in their square. -->
<Story name="Letters" asChild>
  <Rows>
    {#each [20, 28, 44] as const as size (size)}
      <Row name="{size} px">
        {#each PAIRS as pair, i (pair)}<ProjectMark
            glyph="initial"
            letters={pair}
            color={colour(i)}
            {size}
          />{/each}
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Every sign, by its group, at 24 px; and emoji, one whose picture does not load. -->
<Story name="Signs and emoji" asChild>
  <Rows>
    {#each GLYPH_GROUPS as group (group.id)}
      <Row name={group.id}>
        {#each group.glyphs as glyph, i (glyph)}
          <span title={glyph}><ProjectMark {glyph} letters="P" color={colour(i)} size={24} /></span>
        {/each}
      </Row>
    {/each}
    <Row name="emoji">
      {#each ['rocket', 'seedling', 'crab', 'evergreen_tree', 'hammer_and_wrench'] as emoji, i (emoji)}
        <ProjectMark glyph="initial" letters="A" {emoji} color={colour(i)} size={44} />
      {/each}
      <ProjectMark glyph="initial" letters="A" emoji={MISSING_EMOJI} color={colour(7)} size={44} />
    </Row>
  </Rows>
</Story>
