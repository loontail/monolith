<script lang="ts">
  // A pick list in a popover, and one whose field stands outside (pick.dom.test.ts).
  import Button from '../Button.svelte';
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
  };

  let { log, names, loading = false, outside = false, highlight = 'first', tab = false }: Props = $props();

  let open = $state(false);
  let text = $state('');
  let anchor = $state<HTMLElement | null>(null);
  // svelte-ignore state_referenced_locally
  const control = new PickControl({ highlight, tab });
  let rows = $derived(names.filter((n) => n.includes(text)));
</script>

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
    <PickList.Root bind:value={text} label="Find a file" control={outside ? control : undefined} {highlight}>
      {#if !outside}<PickList.Field placeholder="Find a file" />{/if}
      <PickList.List>
        {#each rows as name (name)}
          <PickList.Item
            value={name}
            label={name}
            match={text ? [[name.indexOf(text), name.indexOf(text) + text.length]] : []}
            disabled={name === 'off.rs'}
            onselect={() => log(`pick ${name}`)}
          />
        {/each}
        {#if loading}<PickList.Loading />{/if}
        <PickList.Empty />
        {#if !outside}<PickList.Add label="New file" onselect={() => log('new')} />{/if}
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
