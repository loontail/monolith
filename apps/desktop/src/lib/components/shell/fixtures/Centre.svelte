<script lang="ts">
  // Test-only: the centre as the window has it, its tabs following the lists as AppShell does.
  import CenterArea from '../CenterArea.svelte';
  import { followLists } from '../start';

  $effect.pre(followLists);
</script>

<CenterArea />
