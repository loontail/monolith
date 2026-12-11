<script lang="ts">
  // A pick list in a popover, and one whose field stands outside (pick.dom.test.ts).
  import Button from '../Button.svelte';
  import type { CutPart } from '../cutParts';
  import * as PickList from '../pick-list-parts';
  import { PickControl } from '../pick.svelte';
  import * as Popover from '../popover-parts';

  type Props = {
    log: (what: string) => void;
    names: readonly string[];
    loading?: boolean;
    outside?: boolean;
    highlight?: 'first' | 'none';
    tab?: boolean;
    /** What the same rows are after a press on `#later`. */
    later?: readonly string[];
    off?: string;
    /** Why the rest could not be read. */
    failed?: string;
    /** The row that is the choice now. */
    current?: string;
    /** Every row's second line, in parts. */
    said?: readonly CutPart[];
  };

  let {
    log,
    names,
    loading = false,
    outside = false,
    highlight = 'first',
    tab = false,
    later,
    off = 'off.rs',
    failed,
    current,
    said,
  }: Props = $props();

  let open = $state(false);
  let text = $state('');
  let came = $state(false);
  let anchor = $state<HTMLElement | null>(null);
  // svelte-ignore state_referenced_locally
  const control = new PickControl({ highlight, tab });
  let rows = $derived((came && later ? later : names).filter((n) => n.includes(text)));
</script>

{#if later}<button id="later" type="button" onclick={() => (came = true)}>later</button>{/if}

{#if outside}
  <input
    id="field"
    bind:this={anchor}
    bind:value={text}
    {@attach control.field}
    onkeydown={(e) => log(`key ${e.key}`)}
  />
  <button id="toggle" type="button" onclick={() => (open = !open)}>open</button>
{/if}

<Popover.Root bind:open>
  {#if !outside}
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} id="trigger">Open</Button>{/snippet}
    </Popover.Trigger>
  {/if}
  <Popover.Content label="Pick" initialFocus={outside ? 'none' : 'first'} {anchor} width={300}>
    <PickList.Root
      bind:value={text}
      label="Find a file"
      control={outside ? control : undefined}
      {highlight}
      {current}
    >
      {#if !outside}<PickList.Field placeholder="Find a file" />{/if}
      <PickList.List>
        {#each rows as name, i (later ? i : name)}
          <PickList.Item
            value={name}
            label={name}
            match={text ? [[name.indexOf(text), name.indexOf(text) + text.length]] : []}
            sub={said}
            disabled={name === off}
            onselect={() => log(`pick ${name}`)}
          />
        {/each}
        {#if loading}<PickList.Loading />{/if}
        {#if failed}<PickList.Failed text={failed} onretry={() => log('retry')} />{/if}
        <PickList.Empty />
        {#snippet adds()}
          {#if !outside}<PickList.Add label="New file" onselect={() => log('new')} />{/if}
        {/snippet}
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
