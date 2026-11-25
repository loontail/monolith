<script lang="ts">
  // A row of the card "Author" (docs/design/redesign/git-profiles.md 2.1): its value at the right;
  // a click or Enter makes the value a field with its text selected. Enter or leaving it saves, Esc
  // keeps the old one; what is wrong stands under the label. While it is saved a spinner stands by
  // the new value, and a value that could not be saved comes back as a field with the reason.
  import { tick } from 'svelte';
  import { Input, SettingRow, Spinner } from '$lib/components/ui';

  interface Props {
    label: string;
    value: string;
    /** `data-setting-row`: Search and links open at it. */
    row: string;
    maxlength: number;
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
  let field = $state<HTMLInputElement | null>(null);
  let button = $state<HTMLElement | null>(null);

  async function edit(start = value): Promise<void> {
    text = start;
    editing = true;
    await tick();
    field?.focus();
    field?.select();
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
    await edit(next);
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

  async function focusRow(): Promise<void> {
    await tick();
    button?.querySelector<HTMLElement>('button')?.focus();
  }
</script>

<div bind:this={button} class="contents">
  {#if editing}
    <!-- The row keeps its height: the field stands where the value was. -->
    <div class="flex min-w-0 items-center gap-[13px] px-3.5 py-1.5" data-setting-row={row} data-editing>
      <span class="grid min-w-0 flex-1">
        <span id="{id}-label" class="truncate">{label}</span>
        {#if problem !== null}
          <span id="{id}-problem" class="text-label wrap-anywhere text-error" role="alert">{problem}</span>
        {/if}
      </span>
      <Input
        bind:ref={field}
        bind:value={text}
        {type}
        size="sm"
        {maxlength}
        spellcheck={false}
        invalid={problem !== null}
        aria-labelledby="{id}-label"
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        class="w-[250px] shrink"
        onkeydown={(event) => void onkeydown(event)}
        oninput={() => (problem = null)}
        onblur={() => void commit()}
      />
    </div>
  {:else}
    <SettingRow
      {label}
      value={saving ?? value}
      data-setting-row={row}
      aria-busy={saving !== null ? 'true' : undefined}
      onclick={() => void edit()}
    >
      {#if saving !== null}<Spinner />{/if}
    </SettingRow>
  {/if}
</div>
