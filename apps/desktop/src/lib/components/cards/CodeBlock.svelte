<script lang="ts">
  // Preformatted text from a request (tool input as JSON, a command): selectable, scrolls.
  import { cn } from '$lib/utils';

  let { text, label, class: className }: { text: string; label?: string; class?: string } = $props();
</script>

<pre
  aria-label={label}
  class={cn(
    'max-h-72 overflow-auto rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-[12px] leading-[1.55] whitespace-pre-wrap text-body select-text [overflow-wrap:anywhere]',
    className,
  )}>{text}</pre>
