<script lang="ts">
  // A link to the outside world. It never navigates: a click opens the confirm dialog,
  // which shows the full address before anything reaches the system browser.
  import { links } from '$lib/stores';
  import Icon from './Icon.svelte';

  let { href, label }: { href: string; label: string } = $props();
</script>

<button type="button" class="external" onclick={() => links.request(href)}>
  <span>{label}</span>
  <Icon name="external" size={12} />
</button>

<style>
  .external {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-thickness: 1px;
  }
  .external:hover {
    text-decoration-thickness: 2px;
  }
</style>
