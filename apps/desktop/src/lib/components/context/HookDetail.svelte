<script lang="ts">
  // A hook's detail (context-tools.md 2.1, Hooks): how its last run ended and, while the process that
  // ran it lives, why; when it ran, what it matches, what it runs and where it is set. No buttons.
  import { hookDetail, type HookItem } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import KeyValues from './KeyValues.svelte';

  let { session, item }: { session: LiveSession; item: HookItem } = $props();
  const t = i18n.t;

  let part = $derived(session.parts.context);
  /** "Why" is live only: the reason of the last run of the running process. */
  let why = $derived(
    item.last && session.running && item.last.process === part.starts
      ? (part.hookProblems.get(item.last.id) ?? null)
      : null,
  );
</script>

<KeyValues rows={hookDetail(item, why, t)} />
