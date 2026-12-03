<script lang="ts">
  // Test-only: the end of the frame row in a row that says its free room, as TitleBar has it.
  import ChatEnd from '../ChatEnd.svelte';
</script>

<header class="flex" data-header>
  <div class="min-w-14 flex-1" data-header-room></div>
  <ChatEnd />
</header>
