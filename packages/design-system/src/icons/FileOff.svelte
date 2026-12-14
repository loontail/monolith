<script lang="ts">
  // A file Monolith cannot show here: a sheet crossed by a slash, as lucide draws what is there but
  // not shown (image-off, eye-off); the corners the slash crosses stay open. It promises no damage
  // and is no Close.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon
  {...props}
  d="M4 7.5V20a2 2 0 0 0 2 2h12M6 2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v8.5M14 2v5a1 1 0 0 0 1 1h5M2 2l20 20"
/>
