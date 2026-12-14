<script lang="ts">
  // "Run in background" on a command or an agent that has run for two seconds: the turn goes on
  // without it. Busy until the CLI says that it moved; a refusal is a notice.
  import { Button } from '@monolith/design-system';
  import { canMoveToBackground } from '$lib/chat/live';
  import type { SubagentItem, ToolItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session, call }: { session: LiveSession; call: ToolItem | SubagentItem } = $props();
  const t = i18n.t;

  let now = $state(Date.now());
  let due = $derived(canMoveToBackground(call.startedAt, now));
  $effect(() => {
    if (due) return;
    const timer = setInterval(() => (now = Date.now()), 250);
    return () => clearInterval(timer);
  });

  let asked = $state<string | null>(null);
  let moved = $derived(session.parts.activity.taskOf(null, call.key)?.background === true);
  let busy = $derived(asked === call.key && !moved);

  async function move(): Promise<void> {
    asked = call.key;
    if (!(await sessions.activity.moveToBackground(session, call.key))) asked = null;
  }
</script>

{#if due && session.running && !moved}
  <Button variant="ghost" size="sm" {busy} onclick={() => void move()} data-run-in-background>
    {t('live.runInBackground')}
  </Button>
{/if}
