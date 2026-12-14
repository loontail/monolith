<script module lang="ts">
  // The type: every text size of the theme (`text-*`: size, line height, weight, tracking), drawn by
  // its tokens; the two families and three weights; code and paths inside words. A component names
  // a size (`text-label`), never a number (eslint `monolith/ui-space`). The toolbar's text size
  // scales them as Settings does.
  import { defineMeta } from '@storybook/svelte-vite';
  import Row from '../parts/Row.svelte';
  import Rows from '../parts/Rows.svelte';
  import { named, ROOT, THEME } from './tokens';

  const { Story } = defineMeta({ title: 'Foundations/Type' });

  /** `--text-page` and its parts (`--text-page--line-height`, …), by size. */
  const SIZES = named(THEME, '--text-')
    .filter((t) => !t.name.includes('--', 2))
    .map((t) => t.name.slice('--text-'.length));
  const WEIGHTS = named(ROOT, '--weight-');
  const SAMPLE = 'Fix the flaky migration test before the release';
</script>

<Story name="Sizes" asChild>
  <Rows>
    {#each SIZES as size (size)}
      <Row name="text-{size}">
        <span
          class="min-w-0 truncate"
          style:font-size="var(--text-{size})"
          style:line-height="var(--text-{size}--line-height)"
          style:font-weight="var(--text-{size}--font-weight, var(--weight-normal))"
          style:letter-spacing="var(--text-{size}--letter-spacing, normal)"
          style:font-family={size === 'code' ? 'var(--code-font)' : undefined}
        >
          {SAMPLE}
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="Families and weights" asChild>
  <Rows>
    <Row name="font-sans">
      <span class="font-sans text-base">Geist: the words of the window — {SAMPLE}</span>
    </Row>
    <Row name="font-mono">
      <span class="font-mono text-code">Geist Mono: code, paths and hashes — cargo test -p monolith-git</span>
    </Row>
    {#each WEIGHTS as weight (weight.name)}
      <Row name={weight.name.slice(2)}>
        <span class="text-subject" style:font-weight="var({weight.name})">{SAMPLE} ({weight.value})</span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Code and paths inside words take the size of the words round them (`mono`). -->
<Story name="Code inside words" asChild>
  <Rows>
    <Row name="mono">
      <p class="text-base">
        Open <span class="mono">src/lib/stores/layout.svelte.ts</span> at line 42 and run
        <span class="mono">pnpm test</span>.
      </p>
    </Row>
    <Row name="fg, muted, faint">
      <p class="grid gap-1 text-base">
        <span class="text-fg">The text: names, what is said.</span>
        <span class="text-muted">Muted: what qualifies it.</span>
        <span class="text-faint">Faint: what is there when looked for.</span>
      </p>
    </Row>
  </Rows>
</Story>
