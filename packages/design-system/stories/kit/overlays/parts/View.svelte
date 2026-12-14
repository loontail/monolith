<script lang="ts">
  // A view of a Handover story: it waits with a panel's LoadingState for `wait` ms (Infinity: for
  // good), then shows its name and where it stands now (`handoverPlace`: shown, going, hidden,
  // coming).
  import { untrack } from 'svelte';
  import { handoverPlace } from '../../../../src/handover';
  import LoadingState from '../../../../src/LoadingState.svelte';

  let { name, wait = 0 }: { name: string; wait?: number } = $props();

  const place = handoverPlace();
  let ready = $state(untrack(() => wait) <= 0);

  $effect(() => {
    if (wait <= 0 || !Number.isFinite(wait)) return;
    const timer = setTimeout(() => (ready = true), wait);
    return () => clearTimeout(timer);
  });
</script>

<div class="relative flex min-h-0 flex-1 flex-col rounded-md border border-line" data-view={name}>
  {#if ready}
    <div class="grid flex-1 place-content-center gap-1 text-center">
      <span class="text-title">{name}</span>
      <span class="text-label text-muted" data-place={place.state}>This view is {place.state}</span>
    </div>
  {:else}
    <LoadingState scale="panel" />
  {/if}
</div>
