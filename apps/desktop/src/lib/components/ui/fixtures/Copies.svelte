<script lang="ts">
  // Copy in each of its forms, with the page's tooltip (copy.dom.test.ts).
  import CopyButton from '../CopyButton.svelte';
  import TipLayer from '../TipLayer.svelte';

  let {
    log,
    picture = () => Promise.resolve(true),
  }: { log: (what: string) => void; picture?: () => Promise<boolean> } = $props();
</script>

<CopyButton text="cargo test" label="Copy command" size="xs" tip="left" data-copy="icon" />
<CopyButton text={() => 'all of the log'} words="ghost" size="sm" data-copy="words" />
<CopyButton text="9f3c2a1d" label="Copy the hash" mark data-copy="value"><span>9f3c2a1</span></CopyButton>
<CopyButton label="Copy image" copy={picture} data-copy="picture" />
<CopyButton
  text={() => {
    log('asked');
    return null;
  }}
  label="Copy public key"
  data-copy="nothing"
/>
<TipLayer />
