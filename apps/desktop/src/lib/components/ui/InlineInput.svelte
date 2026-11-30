<script lang="ts">
  // A name renamed in place: the text itself takes the caret. It stands where the name stood and is
  // drawn as that text was, its font, size, weight, colour, line height and letter spacing inherited:
  // no ground, edge, ring or padding, and nothing moves when it comes or goes. It is as wide as what
  // is typed, up to its place. It exists only while the name is edited, so it takes the focus as it
  // comes, the caret at the end (in view) and nothing selected. Its owner says what Enter, Esc and leaving do.
  import { tick } from 'svelte';
  import { cn } from '$lib/utils';
  import { notInButton } from './around';
  import type { InlineInputProps } from './types';

  let {
    ref = $bindable(null),
    value = $bindable(''),
    invalid = false,
    class: className,
    ...rest
  }: InlineInputProps = $props();

  notInButton('A field');

  /**
   * A text longer than its place scrolls inside it to the caret at its end: focused without
   * scrolling the page, the field itself does not scroll to the caret on its own.
   */
  function showEnd(el: HTMLInputElement): void {
    if (el.selectionEnd === el.value.length) el.scrollLeft = el.scrollWidth;
  }

  /**
   * Once the update that brought it is done: a menu that started the rename let go of the focus.
   * While it is typed at its end, the end stays in view.
   */
  function caretAtEnd(el: HTMLInputElement): () => void {
    void tick().then(() => {
      if (!el.isConnected) return;
      el.focus({ preventScroll: true });
      const end = el.value.length;
      el.setSelectionRange(end, end);
      showEnd(el);
    });
    const typed = (): void => showEnd(el);
    el.addEventListener('input', typed);
    return () => el.removeEventListener('input', typed);
  }
</script>

<input
  bind:this={ref}
  bind:value
  type="text"
  autocomplete="off"
  spellcheck="false"
  aria-invalid={invalid ? 'true' : undefined}
  {...rest}
  class={cn('inline-input', className)}
  data-inline-input
  {@attach caretAtEnd}
/>

<style>
  .inline-input {
    box-sizing: content-box;
    min-width: 1ch;
    max-width: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    font: inherit;
    letter-spacing: inherit;
    word-spacing: inherit;
    text-transform: inherit;
    color: inherit;
    vertical-align: baseline;
    field-sizing: content;
  }
  /* Its caret is its focus: no ring, also from the keys. */
  .inline-input,
  .inline-input:focus-visible {
    outline: none;
  }
  .inline-input[aria-invalid='true'] {
    color: var(--error-text);
  }
  .inline-input:disabled {
    color: var(--fg-disabled);
  }
  /* WebKit may not size a field by its content yet: there it takes its place. */
  @supports not (field-sizing: content) {
    .inline-input {
      width: 100%;
    }
  }
</style>
