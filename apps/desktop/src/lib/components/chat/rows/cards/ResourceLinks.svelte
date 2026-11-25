<script lang="ts">
  // An MCP call's resource links (W3-06b; ide §8.1): each with its name, type and size. A
  // `file:` link on a local drive is a path link (it opens only when it is in the chat's
  // roots), a web link goes through the confirm dialog, anything else stays text.
  import FileIcon from '@lucide/svelte/icons/file';
  import Globe from '@lucide/svelte/icons/globe';
  import { formatBytes } from '$lib/chat/composer';
  import type { ResourceLink } from '$lib/chat/cards';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links as linkDialog } from '$lib/stores';
  import VisibleText from '../../../cards/VisibleText.svelte';
  import PathLink from '../../PathLink.svelte';

  let { links }: { links: ResourceLink[] } = $props();
  const t = i18n.t;
</script>

<div class="rounded-md border border-line surface-card px-3.5 py-2" data-resource-links={links.length}>
  <p class="pb-1 text-caption font-medium text-faint">{t('toolCard.resources')}</p>
  <ul class="flex flex-col gap-1 text-label">
    {#each links as link, i (i)}
      <li class="flex min-w-0 items-baseline gap-2">
        {#if link.href}<Globe class="size-3.5 shrink-0 self-center text-faint" />{:else}<FileIcon
            class="size-3.5 shrink-0 self-center text-faint"
          />{/if}
        <span class="min-w-0 truncate">
          {#if link.path}
            <PathLink path={link.path} text={link.title ?? link.name} class="focus-inset" />
          {:else if link.href}
            <button
              type="button"
              class="text-left text-nav underline decoration-fg/30 underline-offset-[3px] focus-inset hover:decoration-fg"
              title={link.href}
              onclick={() => link.href && linkDialog.request(link.href)}
            >
              <VisibleText text={link.title ?? link.name} />
            </button>
          {:else}
            <span class="text-nav" title={link.uri}><VisibleText text={link.title ?? link.name} /></span>
          {/if}
        </span>
        <span class="shrink-0 text-caption text-faint tabular-nums">
          {[link.mimeType, link.size !== null ? formatBytes(link.size) : null].filter(Boolean).join(' · ')}
        </span>
      </li>
    {/each}
  </ul>
</div>
