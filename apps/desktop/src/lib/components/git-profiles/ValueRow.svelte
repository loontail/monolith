<script lang="ts">
  // A row of the card "Author": its value at the right;
  // a click or Enter makes the value itself the field, in its place and look, the caret at its end.
  // Enter or leaving it saves, Esc keeps the old one; what is wrong stands under the label. While it
  // is saved a spinner stands by the new value, and a value that could not be saved comes back as a
  // field with the reason.
  import { tick } from 'svelte';
  import { InlineInput, inlinePlace, SettingRow, Spinner } from '$lib/components/ui';

  interface Props {
    label: string;
    value: string;
    /** `data-setting-row`: Search and links open at it. */
    row: string;
    maxlength: number;
    /** What is typed: an e-mail asks for the keys of one (the field stays a text one, for its caret). */
    type?: 'text' | 'email';
    /** What is wrong with a value; null: nothing. */
    validate: (value: string) => string | null;
    /** Saves it: null, or why it could not be. */
    save: (value: string) => Promise<string | null>;
  }

  let { label, value, row, maxlength, type = 'text', validate, save }: Props = $props();
  const id = $props.id();

  let editing = $state(false);
  let text = $state('');
  let problem = $state<string | null>(null);
  /** The value on its way. */
  let saving = $state<string | null>(null);

  /** The field comes with the focus, the caret at the end (`InlineInput`). */
  function edit(start = value): void {
    text = start;
    editing = true;
  }

  async function commit(): Promise<void> {
    if (!editing) return;
    const next = text.trim();
    if (next === value) {
      editing = false;
      problem = null;
      return;
    }
    problem = validate(next);
    if (problem !== null) return;
    editing = false;
    saving = next;
    const refused = await save(next);
    saving = null;
    if (refused === null) return;
    problem = refused;
    edit(next);
  }

  async function onkeydown(event: KeyboardEvent): Promise<void> {
    if (event.key === 'Enter') {
      event.preventDefault();
      await commit();
      if (!editing) await focusRow();
    } else if (event.key === 'Escape') {
      // The field's, not the window's.
      event.preventDefault();
      event.stopPropagation();
      editing = false;
      problem = null;
      await focusRow();
    }
  }

  /** The row's button again: it is the one of this row (the card's line needs the row as its child). */
  async function focusRow(): Promise<void> {
    await tick();
    document.querySelector<HTMLElement>(`[data-value-row="${id}"]`)?.focus();
  }
</script>

{#if editing}
  <!-- The row as `SettingRow` draws it: the value stands where it stood, in its colour, and is the
       field. Its place is the half of the row at the right, as the box it replaced was. -->
  <div class="flex min-w-0 items-center gap-[13px] px-3.5 py-[11px]" data-setting-row={row} data-editing>
    <span class="grid min-w-0 flex-1">
      <span id="{id}-label" class="truncate">{label}</span>
      {#if problem !== null}
        <span id="{id}-problem" class="text-label wrap-anywhere text-error" role="alert">{problem}</span>
      {/if}
    </span>
    <span class="flex max-w-[50%] min-w-0 flex-1 justify-end text-muted" {@attach inlinePlace}>
      <InlineInput
        bind:value={text}
        inputmode={type === 'email' ? 'email' : undefined}
        {maxlength}
        invalid={problem !== null}
        aria-labelledby="{id}-label"
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        class="text-right"
        onkeydown={(event) => void onkeydown(event)}
        oninput={() => (problem = null)}
        onblur={() => void commit()}
      />
    </span>
  </div>
{:else}
  <SettingRow
    {label}
    value={saving ?? value}
    data-setting-row={row}
    data-value-row={id}
    aria-busy={saving !== null ? 'true' : undefined}
    onclick={() => edit()}
  >
    {#if saving !== null}<Spinner />{/if}
  </SettingRow>
{/if}
