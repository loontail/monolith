<script lang="ts">
  // A project view whose package has not landed (W4-04's Git, W4-05's Search). It is never
  // listed while PROJECT_VIEW_SHOWN says so; a stored choice of it falls back to Files.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectViewProps } from './project-views';

  let { projectId }: ProjectViewProps = $props();
  const t = i18n.t;
</script>

<p class="p-4 text-[12.5px] text-faint" data-project-placeholder={projectId}>{t('layout.placeholder')}</p>
