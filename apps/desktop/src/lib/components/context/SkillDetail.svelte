<script lang="ts">
  // A skill's detail: its state, its file and what its list entry costs (where it comes from stands
  // in its row); "Open SKILL.md" opens the file in an editor tab where Claude Code named it (a
  // built-in skill has none).
  // "Turn off here" for the skills `skillOverrides` reaches, "Turn on here" for one this chat turned
  // off. A skill goes to the running process at once. The button keeps the focus while the click
  // runs, and the focus goes to the one that takes its place.
  import { Button } from '@monolith/design-system';
  import { FileTypeIcon } from '@monolith/design-system/icons';
  import { baseName } from '$lib/context/format';
  import { skillDetail, type SkillItem } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import KeyValues from './KeyValues.svelte';
  import { refocus } from './refocus';

  let { session, item, onopen }: { session: LiveSession; item: SkillItem; onopen: (path: string) => void } =
    $props();
  const t = i18n.t;

  let part = $derived(session.parts.extensions);
  let busy = $derived(part.busy.has(item.key));
  let error = $derived(part.errors.get(item.key) ?? null);
  let off = $derived(item.state === 'offHere');
  let canOff = $derived(item.switchable && (item.state === 'loaded' || item.state === 'available'));

  async function choose(next: boolean): Promise<void> {
    await sessions.extensions.choose(session, item.key, { kind: 'skill', name: item.skill, off: next });
    void refocus(item.key, [`[data-skill-action="${next ? 'on' : 'off'}"]`, '[data-skill-action]']);
  }
</script>

<KeyValues rows={skillDetail(item, t)} />
{#if item.path || off || canOff}
  <div class="flex items-center gap-2">
    {#if item.path}
      {@const path = item.path}
      {@const name = baseName(path)}
      <Button variant="quiet" size="sm" onclick={() => onopen(path)} data-skill-open>
        {#snippet leading()}<FileTypeIcon {name} />{/snippet}
        {t('ctx.open', { name })}
      </Button>
    {/if}
    <span class="flex-1"></span>
    {#if off}
      <Button variant="quiet" size="sm" {busy} onclick={() => void choose(false)} data-skill-action="on">
        {t('ctx.turnOnHere')}
      </Button>
    {:else if canOff}
      <Button variant="ghost" size="sm" {busy} onclick={() => void choose(true)} data-skill-action="off">
        {t('ctx.turnOffHere')}
      </Button>
    {/if}
  </div>
{/if}
{#if error}<p class="text-error wrap-anywhere" role="alert">{error.message || error.code}</p>{/if}
