<script lang="ts">
  // The button a whole row is, under what the row holds: a link in the row stays a control of its own.
  import { Pressable, Tip } from '$lib/components/ui';

  interface Props {
    /** The id of the words it is called by. */
    labelledby: string;
    expanded?: boolean | undefined;
    /** What the row shows only a part of. */
    tip?: string | undefined;
    onclick: () => void;
  }

  let { labelledby, expanded, tip = '', onclick }: Props = $props();
</script>

<Tip text={tip}>
  {#snippet children({ props })}
    <Pressable
      {...props}
      inset
      class="absolute inset-0"
      aria-labelledby={labelledby}
      aria-expanded={expanded}
      {onclick}
    />
  {/snippet}
</Tip>
