<script lang="ts">
  // "Stop this agent", "Stop this workflow", "Stop this command" (docs/design/redesign/
  // agents-inbox.md 2.2): it stops at once on the click and reads "Stopping…" until the end comes, or
  // for 10 s; then why it did not stop, and it works again. The focus it had while it stops goes to
  // "All agents", so Esc still goes back.
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { CommandError } from '$lib/runtime/types';
  import { focusBackWhenOff } from './focus.svelte';

  interface Props {
    label: string;
    stopping: boolean;
    error: CommandError | null;
    onstop: () => void;
  }

  let { label, stopping, error, onstop }: Props = $props();
  const t = i18n.t;

  let box: HTMLElement | undefined = $state();
  focusBackWhenOff(
    () => !stopping,
    () => box,
  );

  let reason = $derived(
    error ? (error.code === 'stopUnconfirmed' ? t('agents.stop.unconfirmed') : error.message) : '',
  );
</script>

<div bind:this={box} class="grid gap-1.5" data-agent-stop>
  <Button variant="danger" full disabled={stopping} onclick={onstop}>
    {stopping ? t('agents.stop.stopping') : label}
  </Button>
  {#if error && !stopping}
    <p class="text-label wrap-anywhere text-error" role="alert">{t('agents.stop.failed', { reason })}</p>
  {/if}
</div>
