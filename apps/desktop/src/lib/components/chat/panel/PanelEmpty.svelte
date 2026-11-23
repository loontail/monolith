<script lang="ts">
  // The empty state of a chat panel tab: its icon and what will show there.
  import type { Component } from 'svelte';

  let { icon: Icon, text }: { icon: Component<{ class?: string }>; text: string } = $props();
</script>

<div class="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
  <span class="grid size-10 place-items-center rounded-full border border-border bg-hover">
    <Icon class="size-[18px] text-muted-foreground" />
  </span>
  <p class="max-w-60 text-[13px] leading-5 text-muted-foreground">{text}</p>
</div>
