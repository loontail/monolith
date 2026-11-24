<script lang="ts" module>
  // KaTeX loads once, on the first formula shown ($lib/katex, its own chunk).
  type Katex = typeof import('$lib/katex');
  let loading: Promise<Katex> | null = null;
  const load = () =>
    (loading ??= import('$lib/katex').catch((e: unknown) => {
      // A failed load leaves formulas as text and is tried again by the next one.
      loading = null;
      throw e;
    }));
</script>

<script lang="ts">
  // A formula (W3-06b): its source until KaTeX has drawn it, and its source for good when
  // KaTeX refuses it (hostile or broken TeX). KaTeX fills its own element; Svelte never
  // renders children into it. `block`: a formula on lines of its own; `display`: drawn in
  // display style (also a `$$…$$` inside a paragraph).
  let { tex, display = false, block = false }: { tex: string; display?: boolean; block?: boolean } = $props();

  let el = $state<HTMLElement | undefined>();
  let drawn = $state(false);
  let failed = $state(false);

  $effect(() => {
    const target = el;
    const source = tex;
    const mode = display || block;
    if (!target) return;
    let alive = true;
    drawn = false;
    failed = false;
    load()
      .then((k) => {
        if (!alive) return;
        if (k.renderMath(target, source, mode)) drawn = true;
        else failed = true;
      })
      .catch(() => {
        if (alive) failed = true;
      });
    return () => {
      alive = false;
    };
  });
  let shown = $derived(display || block ? `$$${tex}$$` : `$${tex}$`);
  let phase = $derived(failed ? 'text' : drawn ? 'drawn' : 'loading');
</script>

<!-- prettier-ignore -->
{#if block}<div class="md-math-block" data-math={phase}><div bind:this={el} class={drawn ? undefined : 'hidden'}></div>{#if !drawn}<code class="md-math-source">{shown}</code>{/if}</div>{:else}<span class={display ? 'md-math md-math-display' : 'md-math'} data-math={phase}><span bind:this={el} class={drawn ? undefined : 'hidden'}></span>{#if !drawn}<code class="md-math-source">{shown}</code>{/if}</span>{/if}
