<script lang="ts">
  // DEV ONLY: fields in every state.
  import {
    Button,
    CardList,
    Field,
    FieldToggle,
    FilePick,
    InlineInput,
    Input,
    SearchField,
    Select,
    Textarea,
  } from '@monolith/design-system';
  import { Globe, Upload } from '@monolith/design-system/icons';
  import { LONG } from './long';
  import Row from './Row.svelte';

  const HOSTS = [
    { value: 'github', label: 'GitHub' },
    { value: 'gitlab', label: 'GitLab' },
  ] as const;
  const AREAS = [
    { 'aria-label': 'Focus', 'data-force': 'focus' },
    { 'aria-label': 'Wrong, focus', invalid: true, 'data-force': 'focus' },
    { 'aria-label': 'Off', disabled: true },
    { 'aria-label': 'Only to read', readonly: true },
  ] as const;

  let name = $state('Claude Side');
  let find = $state('size_for');
  let whole = $state(false);
  let sensitive = $state(true);
  let regex = $state(false);
  let reason = $state('');
  let message = $state('Update the README\n\nSay what the runtime limits are.');
  let host = $state<'github' | 'gitlab'>('github');
  let picked = $state('Nothing picked');
</script>

<Row name="input">
  <Input class="w-[200px]" aria-label="Name" bind:value={name} data-measure="input-md" data-walk="input" />
  <Input class="w-[160px]" aria-label="Empty" placeholder="gitlab.com" />
  <Input class="w-[160px]" aria-label="Focus" value="Focused" data-force="focus" />
  <Input class="w-[160px]" aria-label="Wrong" value="not an address" invalid />
  <Input class="w-[160px]" aria-label="Wrong, focus" value="not an address" invalid data-force="focus" />
  <Input class="w-[160px]" aria-label="Off" value="Off" disabled />
  <Input class="w-[160px]" aria-label="Read" value="Only to read" readonly />
  <Input class="w-[160px]" aria-label="Code" value="git@host:a/b.git" mono />
</Row>
<Row name="input sm, xs">
  <Input size="sm" class="w-[200px]" aria-label="Small" value="In a panel" data-measure="input-sm" />
  <Input size="xs" class="w-[160px]" aria-label="Tiny" value="resize.rs" data-measure="input-xs" />
  <!-- A bare field is a strip's: the strip shows its focus. -->
  <div
    class="flex h-[30px] w-[180px] items-center rounded-md border border-line px-2.5 focus-within:border-edge-focus keys:focus-within:border-focus"
  >
    <Input bare aria-label="Bare" placeholder="Find in page" />
  </div>
  <Input
    bare="line"
    class="w-[200px]"
    aria-label="Bare, among controls"
    placeholder="or say what to do instead"
  />
  <!-- A page's title renamed in place (a thing's head in Settings): the text itself, at its size. -->
  <div class="flex w-[220px] text-page">
    <InlineInput aria-label="Title, renamed" value="Claude Personal" />
  </div>
  <Input class="w-[220px]" aria-label="Address" value="localhost:5173">
    {#snippet leading()}<Globe size={16} class="shrink-0 text-muted" />{/snippet}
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
  <SearchField class="w-[160px]" placeholder="Focus" value="resize" data-force="focus" />
  <SearchField class="w-[160px]" placeholder="Off" value="resize" disabled />
  <SearchField class="w-[160px]" placeholder="Read" value="resize" readonly />
  <span
    class="grid w-[300px] rounded-pop border border-line-strong p-1.5 surface-card shadow-pop frost frost-pop glass:p-1 [--field:var(--ground)]"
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
<Row name="toggles">
  <!-- As they stand in a field: 4 px into its 8. -->
  <span class="flex items-center gap-1 rounded-md border border-line-strong p-[3px] surface-card">
    {#each [false, true] as pressed (pressed)}
      <FieldToggle label="Match case" text="Aa" {pressed} onchange={() => undefined} />
      {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
        <FieldToggle label="Match case" text="Aa" {pressed} onchange={() => undefined} data-force={force} />
      {/each}
      <FieldToggle label="Match case" text="Aa" {pressed} onchange={() => undefined} disabled />
    {/each}
  </span>
</Row>

<Row name="text area">
  <span class="grid w-[300px] rounded-lg border border-line-strong p-4 surface-card">
    <Textarea
      bind:value={reason}
      placeholder="Why not?"
      aria-label="Reason"
      data-measure="textarea"
      data-walk="textarea"
    />
  </span>
  <!-- A bare field's edge and focus are its card's, as a commit message's are. -->
  <span class="grid w-[300px]">
    <CardList>
      <span class="block px-3.5 py-[11px]">
        <Textarea bare bind:value={message} minHeight={70} maxHeight={120} aria-label="Message" />
      </span>
    </CardList>
  </span>
  <span class="grid w-[300px]">
    <Textarea rows={2} value="Wrong" invalid aria-label="Two rows" data-measure="textarea-rows" />
  </span>
</Row>
<Row name="its states">
  {#each AREAS as state (state['aria-label'])}
    <span class="grid w-[130px] shrink-0"><Textarea rows={2} value={state['aria-label']} {...state} /></span>
  {/each}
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

<Row name="field, long">
  <Field label={LONG} hint={LONG} error={LONG} class="w-[258px]" data-narrow>
    {#snippet children({ id, describedby, invalid })}
      <Input {id} aria-describedby={describedby} {invalid} value="a" />
    {/snippet}
  </Field>
  <Field label="Host" class="w-[220px]">
    {#snippet children({ id, describedby })}
      <Select
        {id}
        aria-describedby={describedby}
        label="Host"
        items={HOSTS}
        bind:value={host}
        class="justify-self-start"
        data-walk="field-select"
      />
    {/snippet}
  </Field>
</Row>

<Row name="file">
  <FilePick multiple onpick={(files) => (picked = files.map((f) => f.name).join(', '))}>
    {#snippet children({ open })}<Button icon={Upload} onclick={open}>Choose files…</Button>{/snippet}
  </FilePick>
  <span class="text-label text-muted">{picked}</span>
</Row>
