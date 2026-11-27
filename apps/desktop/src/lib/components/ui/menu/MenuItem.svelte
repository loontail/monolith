<script lang="ts">
  import { DropdownMenu, mergeProps } from 'bits-ui';
  import type { MenuItemProps } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let {
    danger = false,
    disabled = false,
    why,
    tip,
    dim = false,
    busy = false,
    keys,
    detail,
    leading,
    onselect,
    ...content
  }: MenuItemProps = $props();

  const menu = menuOf('Item');

  /** The user's own click, release or key chose it, this moment. A key, and a release after a
   * press elsewhere, become a click the menu makes, which no browser calls the user's. */
  let chosen = false;
  function note(e: Event) {
    const own = e instanceof KeyboardEvent ? e.key === 'Enter' || e.key === ' ' : true;
    if (!e.isTrusted || !own) return;
    chosen = true;
    queueMicrotask(() => (chosen = false));
  }

  function select(e: Event) {
    const user = { isTrusted: chosen, detail: 1 };
    chosen = false;
    // Off or at work: the menu stays, nothing runs.
    if (why || busy) e.preventDefault();
    else onselect(e, user);
  }
</script>

<DropdownMenu.Item disabled={disabled && !why} onSelect={select}>
  {#snippet child({ props })}
    <MenuRowFrame
      props={mergeProps({ onkeydown: note, onpointerup: note, onclick: note }, props)}
      look={menu.look}
      tall={Boolean(detail || leading)}
      {danger}
      {why}
      {tip}
      {dim}
      {busy}
      {keys}
    >
      <MenuRow {...content} {detail} {leading} {keys} {busy} />
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.Item>
