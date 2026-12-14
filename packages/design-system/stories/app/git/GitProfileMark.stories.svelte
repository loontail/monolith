<script module lang="ts">
  // A Git profile's ring (GitProfileMark): the picture its e-mail makes, or the account's picture it
  // chose, in a ring of its colour; without a colour the neutral ring of a repository's own identity
  // with its letters. Every size, the dot of something not as written, and half seen while it is
  // being written.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitProfileMark from '$lib/components/git-profiles/GitProfileMark.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SIZES = [18, 20, 24, 28, 44] as const;

  const { Story } = defineMeta({
    title: 'App/Git/GitProfileMark',
    component: GitProfileMark,
    args: {
      letters: 'P',
      color: AVATAR_COLORS[2],
      email: 'sam@example.com',
      size: 28,
      dot: false,
      dim: false,
    },
    argTypes: {
      size: { control: 'inline-radio', options: SIZES },
      color: { control: 'color' },
      email: { control: 'text' },
      photo: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<Story name="Sizes, colours and states" asChild>
  <Rows>
    {#each SIZES as size (size)}
      <Row name={`${size}`}>
        <GitProfileMark letters="P" color={AVATAR_COLORS[2]} email="sam@example.com" {size} />
        <GitProfileMark letters="W" color={AVATAR_COLORS[4]} email="sam@work.example.com" {size} />
        <GitProfileMark letters="SK" color={null} {size} />
      </Row>
    {/each}
    <Row name="letters">
      <GitProfileMark letters="P" color={AVATAR_COLORS[1]} size={28} />
      <GitProfileMark letters="OS" color={AVATAR_COLORS[5]} size={28} />
    </Row>
    <Row name="dot">
      <GitProfileMark letters="W" color={AVATAR_COLORS[4]} email="sam@work.example.com" size={28} dot />
      <GitProfileMark letters="SK" color={null} size={20} dot />
    </Row>
    <Row name="dim">
      <GitProfileMark letters="W" color={AVATAR_COLORS[4]} email="sam@work.example.com" size={28} dim />
    </Row>
  </Rows>
</Story>
