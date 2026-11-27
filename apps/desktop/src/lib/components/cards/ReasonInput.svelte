<script lang="ts">
  // What to do instead, in the row of a card's buttons (docs/design/redesign/chat.md 2.13): it goes
  // with the refusal (Deny, Keep planning). Enter with text refuses with it; Ctrl+Backspace in it
  // does too (the card's `card.deny`). Narrow, it takes a row of its own where it stands: under the
  // buttons before it, over the refusal, so Tab goes the way the rows read. It is the design
  // system's bare field among controls: no box, set off from the buttons by its margin, a line under
  // the text while it has the focus.
  import { Input } from '$lib/components/ui';

  interface Props {
    value: string;
    placeholder: string;
    disabled?: boolean;
    /** Enter with text in it. */
    onenter: () => void;
  }

  let { value = $bindable(''), placeholder, disabled = false, onenter }: Props = $props();

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.altKey) return;
    if (value.trim() === '') return;
    event.preventDefault();
    onenter();
  }
</script>

<Input
  bare="line"
  bind:value
  {placeholder}
  {disabled}
  aria-label={placeholder}
  maxlength={2000}
  class="mx-[11px] min-w-[140px] flex-1 @max-[520px]/chat:basis-full"
  {onkeydown}
  data-card-reason
/>
