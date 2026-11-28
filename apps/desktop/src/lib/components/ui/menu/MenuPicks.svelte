<script lang="ts">
  // Rows of which one is the current one. With a listener the parent decides: a pick that asks first
  // does not move the check. Picking the current one again changes nothing and asks nothing.
  import { DropdownMenu } from 'bits-ui';
  import { fromKey, toKey } from '../choice';
  import type { MenuPicksProps } from '../types';
  import { ROW_GAP } from './look';
  import { menuOf } from './state';

  let { value = $bindable(), label, onchange, children }: MenuPicksProps = $props();

  const menu = menuOf('Picks');
  const labelledby = menu.label;
  menu.label = undefined;

  function set(key: string) {
    const next = fromKey(key);
    if (next === value) return;
    if (onchange) onchange(next);
    else value = next;
  }
</script>

<DropdownMenu.RadioGroup bind:value={() => toKey(value), set}>
  {#snippet child({ props })}
    <!-- As far from a row before or after it as a row is from the next. -->
    <div {...props} aria-label={label} aria-labelledby={label ? undefined : labelledby} class={ROW_GAP}>
      {@render children()}
    </div>
  {/snippet}
</DropdownMenu.RadioGroup>
