<script lang="ts">
  // DEV ONLY: fields in every state.
  import { Button, Field, FieldToggle, FilePick, Input, SearchField, Textarea } from '$lib/components/ui';
  import { Globe, Upload } from '$lib/components/ui/icons';
  import Row from './Row.svelte';

  let name = $state('Claude Side');
  let find = $state('size_for');
  let whole = $state(false);
  let sensitive = $state(true);
  let regex = $state(false);
  let reason = $state('');
  let message = $state('Update the README\n\nSay what the runtime limits are.');
  let picked = $state('Nothing picked');
</script>

<Row name="input">
  <Input class="w-[200px]" aria-label="Name" bind:value={name} data-measure="input-md" data-walk="input" />
  <Input class="w-[160px]" aria-label="Empty" placeholder="gitlab.com" />
  <Input class="w-[160px]" aria-label="Focus" value="Focused" data-force="focus" />
  <Input class="w-[160px]" aria-label="Wrong" value="not an address" invalid />
  <Input class="w-[160px]" aria-label="Off" value="Off" disabled />
  <Input class="w-[160px]" aria-label="Read" value="Only to read" readonly />
  <Input class="w-[160px]" aria-label="Code" value="git@host:a/b.git" mono />
</Row>
<Row name="input sm, xs">
  <Input size="sm" class="w-[200px]" aria-label="Small" value="In a panel" data-measure="input-sm" />
  <Input size="xs" class="w-[160px]" aria-label="Tiny" value="resize.rs" data-measure="input-xs" />
  <Input class="w-[220px]" aria-label="Address" value="localhost:5173">
    {#snippet leading()}<Globe size={15} class="shrink-0 text-muted" />{/snippet}
    {#snippet trailing()}<span class="text-label text-muted">Web</span>{/snippet}
  </Input>
</Row>

<Row name="search">
  <SearchField
    class="w-[240px]"
    placeholder="Find in files"
    bind:value={find}
    data-measure="search-md"
    data-walk="search"
  />
  <SearchField class="w-[240px]" placeholder="Filter" value="" busy />
  <span
    class="grid w-[300px] rounded-lg border border-line-strong p-1.5 surface-card [--field:var(--ground)]"
  >
    <SearchField size="pop" placeholder="Find a file" value="" data-measure="search-pop" />
  </span>
  <SearchField class="w-[300px]" placeholder="Find" value="resize">
    {#snippet toggles()}
      <FieldToggle
        label="Match case"
        text="Aa"
        keys={['Alt', 'C']}
        bind:pressed={sensitive}
        data-measure="toggle"
        data-walk="toggle"
      />
      <FieldToggle label="Whole words" text="ab" bind:pressed={whole} />
      <FieldToggle label="Regular expression" text=".*" bind:pressed={regex} />
    {/snippet}
  </SearchField>
</Row>

<Row name="text area">
  <span class="grid w-[300px] rounded-xl border border-line-strong p-4 surface-card">
    <Textarea
      bind:value={reason}
      placeholder="Why not?"
      aria-label="Reason"
      data-measure="textarea"
      data-walk="textarea"
    />
  </span>
  <!-- The focus of a bare field is its card's. -->
  <span
    class="grid w-[300px] rounded-md border border-line px-3.5 py-[11px] surface-card transition-colors focus-within:border-fg"
  >
    <Textarea bare bind:value={message} minHeight={70} maxHeight={120} aria-label="Message" />
  </span>
  <span class="grid w-[300px]">
    <Textarea rows={2} value="Wrong" invalid aria-label="Two rows" data-measure="textarea-rows" />
  </span>
</Row>

<Row name="field">
  <Field label="Address" hint="Without https://" class="w-[220px]">
    {#snippet children({ id, describedby, invalid })}
      <Input {id} aria-describedby={describedby} {invalid} value="gitlab.com" />
    {/snippet}
  </Field>
  <Field label="E-mail" error="That is not an address" class="w-[220px]">
    {#snippet children({ id, describedby, invalid })}
      <Input {id} aria-describedby={describedby} {invalid} value="sam@" />
    {/snippet}
  </Field>
</Row>

<Row name="file">
  <FilePick multiple onpick={(files) => (picked = files.map((f) => f.name).join(', '))}>
    {#snippet children({ open })}<Button icon={Upload} onclick={open}>Choose files…</Button>{/snippet}
  </FilePick>
  <span class="text-label text-muted">{picked}</span>
</Row>
