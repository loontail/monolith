<script lang="ts">
  // Buttons with tooltips in a keyed list (tip.dom.test.ts), as the tab strip has them: one that
  // leaves the list goes while the list is drawn.
  import { tipProps } from '../tip';

  let names = $state(['a', 'b']);

  export function drop(name: string): void {
    names = names.filter((other) => other !== name);
  }
</script>

{#each names as name (name)}
  <button {...tipProps({ text: `Tip ${name}` })} data-name={name}>{name}</button>
{/each}
