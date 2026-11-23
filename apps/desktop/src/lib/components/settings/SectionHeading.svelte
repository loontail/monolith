<script lang="ts">
  // The heading of a Settings section: its title and, when it has one, what it is about.
  let { title, body }: { title: string; body?: string } = $props();
</script>

<header class="mb-5">
  <h2 class="text-[18px] leading-7 font-semibold text-foreground">{title}</h2>
  {#if body}<p class="mt-1 max-w-[520px] text-[13px] leading-5 text-muted-foreground">{body}</p>{/if}
</header>
