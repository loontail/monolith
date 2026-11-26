<script lang="ts">
  // Gives an element a tooltip (tip.ts; `TipLayer` shows it): `<Tip text="…">{#snippet
  // children({ props })}<span {...props}>…</span>{/snippet}</Tip>`. What it says is also the
  // element's description, so it must be more than the element's name.
  import { tipProps } from './tip';
  import type { TipProps } from './types';

  let { text, keys, side, lines = false, off = false, children }: TipProps = $props();

  let attributes = $derived(
    off || text === '' ? {} : { ...tipProps({ text, keys, side, lines }), 'aria-description': text },
  );
</script>

{@render children({ props: attributes })}
