<script lang="ts">
  // Settings › Editor and terminal (W4-12): the section shell. Its panels come from
  // LANGUAGE_PANELS (./panels.ts), so W4-10's per-language panel is one registration line.
  import { LANGUAGE_PANELS } from './panels';
</script>

<div class="flex flex-col gap-8">
  {#each LANGUAGE_PANELS as panel (panel.id)}
    <panel.component />
  {/each}
</div>
