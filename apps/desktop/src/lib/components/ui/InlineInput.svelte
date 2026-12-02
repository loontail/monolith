<script lang="ts">
  // A name renamed in place: the text itself takes the caret. It stands where the name stood and is
  // drawn as that text was, its font, size, weight, colour, line height and letter spacing inherited:
  // no ground, edge, ring or padding, and nothing moves when it comes or goes. It is as wide as what
  // is typed, up to its place. It exists only while the name is edited, so it takes the focus as it
  // comes, the whole name selected and the caret at its start: a long name stays where its label
  // stood, typing replaces it, End and the arrows move from there. Its owner says what Enter, Esc
  // and leaving do.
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
   * The selection runs backward, so the caret, which the field keeps in view, is at the start and
   * the text does not scroll. While it is typed at its end, the end stays in view.
   */
  function selectAll(el: HTMLInputElement): () => void {
    void tick().then(() => {
      if (!el.isConnected) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(0, el.value.length, 'backward');
      el.scrollLeft = 0;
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
  {@attach selectAll}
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
