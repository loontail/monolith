<script lang="ts">
  // The media viewer over an area of the page, three pictures (or `count`) and one action
  // (media.dom.test.ts).
  import IconButton from '../IconButton.svelte';
  import { Copy } from '../icons';
  import MediaViewer from '../MediaViewer.svelte';

  let { log, count = 0 }: { log: (what: string) => void; count?: number } = $props();

  const PICTURE = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/%3E';
  // svelte-ignore state_referenced_locally
  const labels =
    count > 0 ? Array.from({ length: count }, (_, i) => `Picture ${i + 1}`) : ['First', 'Second', 'Third'];
  const items = labels.map((label, i) => ({ key: `k${i}`, label }));
  let open = $state(false);
  let at = $state(1);
</script>

<button id="opener" onclick={() => (open = true)}>Open</button>
<button id="elsewhere" onclick={() => log('elsewhere')}>Elsewhere</button>
<div id="area" style="position: relative">
  <MediaViewer
    {open}
    label="Images of the chat"
    {items}
    {at}
    src={PICTURE}
    scope="area"
    onchange={(next) => {
      log(`change ${next}`);
      at = next;
    }}
    onclose={() => {
      log('close');
      open = false;
    }}
  >
    {#snippet thumb(item)}<span data-thumb={item.key}></span>{/snippet}
    {#snippet actions()}<IconButton
        size="sm"
        label="Copy image"
        icon={Copy}
        onclick={() => log('copy')}
      />{/snippet}
  </MediaViewer>
</div>
