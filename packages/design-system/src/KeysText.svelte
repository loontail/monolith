<script lang="ts">
  // Words that name keys, as one run of text (one item of a flex box too): each placeholder of the
  // message that `keys` names is drawn as its caps, small and in the colour of the words; the rest
  // are the message's words.
  import { i18n } from '$lib/i18n/index.svelte';
  import Keys from './Keys.svelte';
  import { keyParts } from './keys';
  import type { KeysTextProps } from './types';

  let { message, params, keys }: KeysTextProps = $props();

  // The message as written: `t` without values leaves its placeholders.
  let parts = $derived(keyParts(i18n.t(message), keys, params));
</script>

<span data-keys-text>
  {#each parts as part, i (i)}{#if 'keys' in part}<Keys
        keys={part.keys}
        size="sm"
        tone="inherit"
        class="mx-px"
      />{:else}{part.text}{/if}{/each}
</span>
