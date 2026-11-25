<script lang="ts">
  // The product mark in the views from before the redesign: `BrandMark`.
  import { BrandMark } from '$lib/components/ui';

  let { size = 24 }: { size?: number } = $props();
</script>

<BrandMark {size} />
