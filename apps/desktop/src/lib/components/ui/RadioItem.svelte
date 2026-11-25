<script lang="ts">
  // One choice of a radio group, without a look (Radio, Segmented, ChoiceTiles, Chips). Arrows,
  // Home and End move and choose, also where nothing is chosen yet; a choice with a reason is
  // reached, says it and is not chosen.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { toKey } from './choice';
  import Pressable from './Pressable.svelte';

  const uid = $props.id();

  let {
    value,
    id,
    disabled = false,
    why,
    busy = false,
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, 'value' | 'title' | 'children'> & {
    value: string;
    why?: string;
    busy?: boolean;
    children: Snippet<[{ checked: boolean }]>;
  } = $props();

  /** The group chooses what an arrow moves the focus to. */
  function unchosen(props: Record<string, unknown>): Record<string, unknown> {
    const out = { ...props };
    delete out.onfocus;
    return out;
  }
</script>

<RadioGroup.Item id={id ?? uid} value={toKey(value)} disabled={disabled === true && !why}>
  {#snippet child({ props, checked })}
    <Pressable {...mergeProps(why || busy ? unchosen(props) : props, rest)} {why} {busy}>
      {@render children({ checked })}
    </Pressable>
  {/snippet}
</RadioGroup.Item>
