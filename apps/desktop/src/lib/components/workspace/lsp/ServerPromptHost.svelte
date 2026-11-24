<script lang="ts">
  // Shows the pending first-open prompt (lspPrompts) in the notices column, bottom right. W3-14
  // may mount ServerPrompt in the editor instead; either way it asks once per language.
  import { fly } from 'svelte/transition';
  import { lspPrompts } from '$lib/stores';
  import ServerPrompt from './ServerPrompt.svelte';
</script>

{#if lspPrompts.pending}
  <div transition:fly={{ y: 8, duration: 150 }}>
    <ServerPrompt
      prompt={lspPrompts.pending}
      busy={lspPrompts.busy}
      onAnswer={(answer, event, path) => void lspPrompts.answer(answer, event, path)}
      onDismiss={() => lspPrompts.dismiss()}
    />
  </div>
{/if}
