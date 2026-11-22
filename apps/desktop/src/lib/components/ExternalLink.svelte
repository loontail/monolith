<script lang="ts">
  // A link to the outside world. It never navigates: a click opens the confirm dialog,
  // which shows the full address before anything reaches the system browser.
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import { links } from '$lib/stores';

  let { href, label }: { href: string; label: string } = $props();
</script>

<button
  type="button"
  class="inline-flex items-center gap-0.5 text-foreground underline decoration-border-strong underline-offset-[3px] transition-colors duration-150 hover:decoration-foreground"
  onclick={() => links.request(href)}
>
  {label}<ArrowUpRight class="size-3 text-muted-foreground" />
</button>
