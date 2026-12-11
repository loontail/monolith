<script lang="ts">
  // What to do instead, in the row of a card's buttons: it goes
  // with the refusal (Deny, Keep planning), which stands at its end (`children`). Enter with text
  // refuses with it; Ctrl+Backspace in it does too (the card's `card.deny`). Narrow, the two take a
  // row of their own under the buttons before them, the refusal still beside the words it sends, so
  // Tab goes the way the rows read. It is the design system's bare field among controls: no box, set
  // off from the buttons by its margin, a line under the text while it has the focus.
  import type { Snippet } from 'svelte';
  import { Input } from '@monolith/design-system';

  interface Props {
    value: string;
    placeholder: string;
    disabled?: boolean;
    /** Enter with text in it. */
    onenter: () => void;
    /** The refusal it goes with, at the row's end. */
    children?: Snippet;
  }

  let { value = $bindable(''), placeholder, disabled = false, onenter, children }: Props = $props();

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.altKey) return;
    if (value.trim() === '') return;
    event.preventDefault();
    onenter();
  }
</script>

<div class="flex min-w-0 flex-1 items-center gap-2 @max-[520px]/chat:basis-full" data-card-reason-row>
  <Input
    bare="line"
    bind:value
    {placeholder}
    {disabled}
    aria-label={placeholder}
    maxlength={2000}
    class="mx-3 min-w-field-sm flex-1"
    {onkeydown}
    data-card-reason
  />
  {@render children?.()}
</div>
