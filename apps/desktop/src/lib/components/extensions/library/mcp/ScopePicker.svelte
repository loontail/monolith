<script lang="ts">
  // Who gets a server (W4-07): each scope with what it means and where it is kept. Project and
  // local need a project, and say so when none is picked.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import type { LibraryScope } from '$lib/library/port';

  let {
    scope,
    project,
    onPick,
  }: {
    scope: LibraryScope;
    /** The project's name; empty when none is shown. */
    project: string;
    onPick: (scope: LibraryScope) => void;
  } = $props();
  const t = i18n.t;
  const SCOPES: readonly { id: LibraryScope; label: MessageKey; note: MessageKey }[] = [
    { id: 'local', label: 'mcp.scope.local', note: 'mcp.scope.localNote' },
    { id: 'user', label: 'mcp.scope.user', note: 'mcp.scope.userNote' },
    { id: 'project', label: 'mcp.scope.project', note: 'mcp.scope.projectNote' },
  ];
</script>

<fieldset class="flex flex-col gap-1.5 text-[12.5px] text-body">
  <legend class="mb-1 text-[12px] text-muted-foreground">{t('mcp.scope')}</legend>
  {#each SCOPES as s (s.id)}
    {@const usable = s.id === 'user' || project !== ''}
    <label class="flex items-start gap-2 {usable ? '' : 'text-faint'}">
      <input
        type="radio"
        name="mcp-scope"
        class="mt-1"
        disabled={!usable}
        checked={scope === s.id}
        onchange={() => onPick(s.id)}
        data-scope={s.id}
      />
      <span class="min-w-0">
        {t(s.label, { project: project || t('mcp.scope.aProject') })}
        <span class="block text-[11.5px] leading-4.5 text-muted-foreground">
          {t(usable ? s.note : 'mcp.scope.pickProject')}
        </span>
      </span>
    </label>
  {/each}
</fieldset>
