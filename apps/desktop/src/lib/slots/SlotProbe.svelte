<script lang="ts">
  // Test-only: a slot component that shows which props it got (slots tests).
  let props: Record<string, unknown> = $props();
</script>

<i data-slot-probe={Object.keys(props).sort().join(',')}></i>
