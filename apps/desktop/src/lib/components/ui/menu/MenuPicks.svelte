<script lang="ts">
  // Rows of which one is the current one. With a listener the parent decides: a pick that asks first
  // does not move the check. Picking the current one again changes nothing and asks nothing.
  import { DropdownMenu } from 'bits-ui';
  import { fromKey, toKey } from '../choice';
  import type { MenuPicksProps } from '../types';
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
    <div {...props} aria-label={label} aria-labelledby={label ? undefined : labelledby}>
      {@render children()}
    </div>
  {/snippet}
</DropdownMenu.RadioGroup>
