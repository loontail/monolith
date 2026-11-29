<script lang="ts">
  // Gives an element a tooltip (tip.ts; `TipLayer` shows it): `<Tip text="…">{#snippet
  // children({ props })}<span {...props}>…</span>{/snippet}</Tip>`. What it says is also the
  // element's description, so it must be more than the element's name; on an element that is only a
  // mark it is the name (`names`), which the element's label says already.
  import { tipProps } from './tip';
  import type { TipProps } from './types';

  let { text, note, keys, side, lines = false, off = false, names = false, children }: TipProps = $props();

  let attributes = $derived.by(() => {
    if (off || text === '') return {};
    const tip = tipProps({ text, note, keys, side, lines });
    return names ? tip : { ...tip, 'aria-description': note ? `${text}, ${note}` : text };
  });
</script>

{@render children({ props: attributes })}
