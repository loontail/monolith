<script lang="ts">
  // One choice of a radio group, without a look (Radio, Segmented, ChoiceTiles, Chips). Arrows,
  // Home and End move and choose; a choice with a reason is reached, says it and is not chosen.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Pressable from './Pressable.svelte';

  let {
    value,
    disabled = false,
    why,
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, 'value' | 'title' | 'children'> & {
    value: string;
    why?: string;
    children: Snippet<[{ checked: boolean }]>;
  } = $props();

  /** The group chooses what an arrow moves the focus to. */
  function unchosen(props: Record<string, unknown>): Record<string, unknown> {
    const out = { ...props };
    delete out.onfocus;
    return out;
  }
</script>

<RadioGroup.Item {value} disabled={disabled === true && !why}>
  {#snippet child({ props, checked })}
    <Pressable {...mergeProps(why ? unchosen(props) : props, rest)} {why}>
      {@render children({ checked })}
    </Pressable>
  {/snippet}
</RadioGroup.Item>
