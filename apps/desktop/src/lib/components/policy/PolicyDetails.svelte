<script lang="ts">
  // What a PolicyView turns off, key by key, with where each key was found (docs/design/
  // policy.md). Shown in the Policy badge's popover. Read-only: no actions at all, and never
  // another account (C5); values are never part of a view.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Landmark from '@lucide/svelte/icons/landmark';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { EFFECT_TEXT, groups, PROBLEM_TEXT, SOURCE_TEXT, tone } from '$lib/policy/model';
  import type { PolicyView } from '$lib/runtime/types';
  import { cn } from '$lib/utils';

  let { view, intro }: { view: PolicyView; intro: string } = $props();
  const t = i18n.t;

  const TITLE: Record<ReturnType<typeof tone>, MessageKey> = {
    blocked: 'policy.title.blocked',
    limited: 'policy.title.limited',
    unknown: 'policy.title.unknown',
  };
  let kind = $derived(tone(view));
  let list = $derived(groups(view));
</script>

<div class="flex max-h-[min(70vh,520px)] flex-col" data-policy-details>
  <div class="flex items-start gap-2.5 px-3.5 pt-3 pb-2">
    <Landmark
      class={cn(
        'mt-0.5 size-4 shrink-0',
        kind === 'blocked' ? 'text-error' : kind === 'limited' ? 'text-attention' : 'text-muted',
      )}
    />
    <div class="min-w-0">
      <h2 class="text-base font-semibold text-fg">{t(TITLE[kind])}</h2>
      <p class="mt-0.5 text-caption leading-[17px] text-muted">{intro}</p>
    </div>
  </div>

  <div class="min-h-0 overflow-y-auto px-1.5 pb-1.5">
    {#each list as group (`${group.source.kind}:${group.source.location}`)}
      <section class="rounded-sm px-2 py-1.5" data-policy-source={group.source.kind}>
        <p class="flex items-center gap-1.5 text-caption leading-4">
          <span class="font-medium text-nav">{t(SOURCE_TEXT[group.source.kind])}</span>
          <span class="text-faint">·</span>
          <span class="text-faint">{group.managed ? t('policy.managed') : t('policy.own')}</span>
        </p>
        <p
          class="truncate font-mono text-caption leading-4 text-faint select-text"
          title={group.source.location}
        >
          {group.source.location}
        </p>
        <ul class="mt-1 flex flex-col gap-1">
          {#each group.keys as key (`${key.key}:${key.effect}`)}
            <li class="flex flex-col" data-policy-key={key.key}>
              <code class="font-mono text-caption leading-4 text-fg select-text [overflow-wrap:anywhere]">
                {key.key}
              </code>
              <span
                class={cn(
                  'text-caption leading-4',
                  key.effect === 'versionBlocked' ? 'text-error' : 'text-muted',
                )}
              >
                {t(EFFECT_TEXT[key.effect])}
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}

    {#if view.notes.length > 0}
      <section class="rounded-sm px-2 py-1.5" data-policy-notes>
        <p class="text-caption leading-4 font-medium text-nav">{t('policy.unreadable')}</p>
        <ul class="mt-1 flex flex-col gap-1">
          {#each view.notes as note (`${note.source.kind}:${note.source.location}`)}
            <li class="flex items-start gap-1.5">
              <CircleAlert class="mt-0.5 size-3 shrink-0 text-attention" />
              <span class="min-w-0 text-caption leading-4 text-muted">
                {t(SOURCE_TEXT[note.source.kind])}, {t(PROBLEM_TEXT[note.problem])}
                <span
                  class="block truncate font-mono text-caption text-faint select-text"
                  title={note.source.location}
                >
                  {note.source.location}
                </span>
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if view.mayApplyUnknown}
      <p
        class="mx-2 mt-1 rounded-sm bg-hover px-2.5 py-2 text-caption leading-[17px] text-nav"
        data-policy-unknown
      >
        {t('policy.unknown')}
      </p>
    {/if}
  </div>

  <p class="border-t border-line px-3.5 py-2 text-caption leading-4 text-faint">{t('policy.change')}</p>
</div>
