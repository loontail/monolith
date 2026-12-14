<script lang="ts">
  // The colours of one theme, by the comment each run of them stands under in tokens.css: a swatch
  // drawn with the token itself, its name, and its value as the browser computes it there.
  import { byNote, computed, headOf, type Token } from './tokens';

  let { theme, tokens }: { theme: 'dark' | 'light'; tokens: readonly Token[] } = $props();

  let root = $state<HTMLElement>();
  /** The computed value of each token that is a colour, once the column is drawn. */
  let values = $state<Record<string, string>>({});

  $effect(() => {
    if (!root) return;
    const next: Record<string, string> = {};
    for (const token of tokens) {
      const value = computed(token.name, root);
      if (value && CSS.supports('color', value)) next[token.name] = value;
    }
    values = next;
  });

  let runs = $derived(byNote(tokens.filter((t) => values[t.name] !== undefined)));
</script>

<div
  class="grid content-start gap-6 rounded-lg surface-ground p-6 text-fg"
  data-theme={theme}
  bind:this={root}
>
  <h2 class="text-page">{theme === 'dark' ? 'Dusk' : 'Fog'}</h2>
  {#each runs as run, i (i)}
    <section class="grid gap-2">
      <h3 class="text-label font-medium text-muted" title={run.note}>{headOf(run.note) || 'Colours'}</h3>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
        {#each run.tokens as token (token.name)}
          <div class="flex min-w-0 items-center gap-2">
            <span
              class="size-8 shrink-0 rounded-sm border border-line"
              style:background="var({token.name})"
              aria-hidden="true"
            ></span>
            <span class="grid min-w-0">
              <span class="truncate text-label mono">{token.name}</span>
              <span class="truncate text-caption text-muted mono" title={token.value}>
                {values[token.name]}
              </span>
            </span>
          </div>
        {/each}
      </div>
    </section>
  {/each}
</div>
