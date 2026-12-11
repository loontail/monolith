<script lang="ts">
  // A name renamed in place: the text itself takes the caret. It stands where the name stood and is
  // drawn as that text was, its font, size, weight, colour, line height and letter spacing
  // inherited, and nothing moves when it comes or goes: without glass no ground, edge, ring or
  // padding; under glass a small field's plate round the text, laid out of its place (its padding
  // taken back by its margins), its ring its focus. It is as wide as what is typed, up to its place.
  // It exists only while the name is edited, so it takes the focus as it comes, the whole name
  // selected and the caret at its start: a long name stays where its label stood, typing replaces
  // it, End and the arrows move from there. Its owner says what Enter, Esc and leaving do.
  import { tick } from 'svelte';
  import { cn } from './base/utils';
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
  /* Under glass a small field (6 round) round the text, 2 px over and under it and 6 px beside it
     (clear of an icon 8 px before it), out of the layout: the text stays where the name stood. Its
     ring is its focus, a step brighter where the pointer put it, the ring's colour where the keys
     did; red where the name is wrong; while it is saved half its plate, the strong line, no light. */
  :global(:root[data-glass]) .inline-input {
    max-width: calc(100% + var(--spacing) * 3);
    margin: calc(var(--spacing) * -0.5) calc(var(--spacing) * -1.5);
    padding: calc(var(--spacing) * 0.5) calc(var(--spacing) * 1.5);
    border-radius: var(--radius-sm);
    background-color: var(--plate);
    box-shadow: var(--glass-edge), var(--glass-seat);
  }
  :global(:root[data-glass]) .inline-input:focus {
    box-shadow: var(--edge-focus-ring), var(--glass-seat);
  }
  :global(:root[data-glass][data-keys]) .inline-input:focus {
    box-shadow: var(--focus-ring), var(--glass-seat);
  }
  :global(:root[data-glass]) .inline-input[aria-invalid='true'] {
    box-shadow:
      var(--lit-over),
      inset 0 0 0 1px var(--error-text),
      var(--lit-under),
      var(--glass-seat);
  }
  :global(:root[data-glass]) .inline-input:disabled {
    background-color: var(--plate-disabled);
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  /* WebKit may not size a field by its content yet: there it takes its place. */
  @supports not (field-sizing: content) {
    .inline-input {
      width: 100%;
    }
  }
</style>
