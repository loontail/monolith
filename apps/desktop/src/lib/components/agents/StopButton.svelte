<script lang="ts">
  // Stop at the right of "All agents", named for what it stops ("Stop this agent", "Stop this
  // workflow", "Stop this command"): it stops at once on the click and reads "Stopping…" until the
  // end comes, or for 10 s; then the view says why it did not stop (StopFailed), and it works again.
  // The focus it had while it stops goes to "All agents", so Esc still goes back.
  import { Button } from '@monolith/design-system';
  import { Stop } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { focusBackWhenOff } from './focus.svelte';

  interface Props {
    /** Its name: what it stops. */
    label: string;
    stopping: boolean;
    onstop: () => void;
  }

  let { label, stopping, onstop }: Props = $props();
  const t = i18n.t;

  let box: HTMLElement | undefined = $state();
  focusBackWhenOff(
    () => !stopping,
    () => box,
  );
</script>

<!-- Its words end on the panel's line, its padding out. -->
<span bind:this={box} class="-mr-2.5 flex shrink-0" data-agent-stop>
  <Button variant="ghostDanger" size="sm" icon={Stop} disabled={stopping} aria-label={label} onclick={onstop}>
    {stopping ? t('agents.stop.stopping') : t('agents.stop')}
  </Button>
</span>
