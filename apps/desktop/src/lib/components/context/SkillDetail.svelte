<script lang="ts">
  // A skill's detail (context-tools.md 2.1, Skills): its state, its file and what its list entry
  // costs; "Turn off here" for the skills `skillOverrides` reaches, "Turn on here" for one this chat
  // turned off. A skill goes to the running process at once.
  import { Button } from '$lib/components/ui';
  import { skillDetail, type SkillItem } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import KeyValues from './KeyValues.svelte';

  let { session, item, onopen }: { session: LiveSession; item: SkillItem; onopen: (path: string) => void } =
    $props();
  const t = i18n.t;

  let part = $derived(session.parts.extensions);
  let busy = $derived(part.busy.has(item.key));
  let error = $derived(part.errors.get(item.key) ?? null);
  let off = $derived(item.state === 'offHere');
  let canOff = $derived(item.switchable && (item.state === 'loaded' || item.state === 'available'));

  function choose(next: boolean): void {
    void sessions.extensions.choose(session, item.key, { kind: 'skill', name: item.skill, off: next });
  }
</script>

<KeyValues rows={skillDetail(item, t)} {onopen} />
{#if off || canOff}
  <div class="flex items-center gap-2">
    <span class="flex-1"></span>
    {#if off}
      <Button variant="quiet" size="sm" {busy} disabled={busy} onclick={() => choose(false)}>
        {t('ctx.turnOnHere')}
      </Button>
    {:else}
      <Button variant="ghost" size="sm" disabled={busy} onclick={() => choose(true)}>
        {t('ctx.turnOffHere')}
      </Button>
    {/if}
  </div>
{/if}
{#if error}<p class="text-error wrap-anywhere" role="alert">{error.message || error.code}</p>{/if}
