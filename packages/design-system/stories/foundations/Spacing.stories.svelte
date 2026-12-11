<script module lang="ts">
  // Space and sizes by name (tokens.css `--space-*`, Tailwind's `--spacing-*` of them: `h-row`,
  // `p-card`, `w-pane`, `gap-groups`). Each is drawn as a bar as long as it is, with what it is for.
  // A component names one of these or a step of the 4 px scale; it writes no length of its own
  // (eslint `monolith/ui-space`).
  import { defineMeta } from '@storybook/svelte-vite';
  import { byNote, headOf, named, ROOT, THEME, type Token } from './tokens';

  const { Story } = defineMeta({ title: 'Foundations/Spacing' });

  const SPACES = named(ROOT, '--space-');
  /** The utilities' names of each space: `--spacing-row` builds `h-row`, `p-row`, … */
  const UTILITY = new Map(
    named(THEME, '--spacing-').map((t) => [
      t.value.replace(/^var\((--space-[\w-]+)\)$/, '$1'),
      t.name.slice('--spacing-'.length),
    ]),
  );
  const STEPS = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12];
</script>

{#snippet bar(token: Token)}
  <div class="grid grid-cols-[200px_120px_minmax(0,1fr)] items-center gap-3">
    <span class="truncate text-label mono">{token.name}</span>
    <span class="truncate text-caption text-muted mono" title={token.value}>
      {UTILITY.get(token.name) ?? ''}
    </span>
    <span class="flex min-w-0 items-center gap-2">
      <span class="h-3 max-w-full shrink-0 rounded-2xs bg-info-fill" style:width="var({token.name})"></span>
      <span class="truncate text-caption text-muted mono">{token.value}</span>
    </span>
  </div>
{/snippet}

<Story name="Spaces and sizes" asChild>
  <div class="grid gap-6">
    {#each byNote(SPACES) as run, i (i)}
      <section class="grid gap-1.5">
        {#if run.note}<h3 class="text-label font-medium text-muted" title={run.note}>
            {headOf(run.note)}
          </h3>{/if}
        {#each run.tokens as token (token.name)}{@render bar(token)}{/each}
      </section>
    {/each}
  </div>
</Story>

<!-- The 4 px scale for what has no name: `gap-2` is 8 px, `p-1.5` 6 px. -->
<Story name="The 4 px scale" asChild>
  <div class="grid gap-1.5">
    {#each STEPS as step (step)}
      <div class="grid grid-cols-[200px_minmax(0,1fr)] items-center gap-3">
        <span class="text-label mono">{step} · {step * 4}px</span>
        <span class="h-3 rounded-2xs bg-info-fill" style:width="calc(var(--spacing) * {step})"></span>
      </div>
    {/each}
  </div>
</Story>
