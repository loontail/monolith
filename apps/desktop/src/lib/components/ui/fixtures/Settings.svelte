<script lang="ts">
  // Settings rows with their controls (rows.test.ts).
  import Input from '../Input.svelte';
  import Segmented from '../Segmented.svelte';
  import SettingRow from '../SettingRow.svelte';
  import Switch from '../Switch.svelte';

  let pull = $state('merge');
</script>

<SettingRow label="Stay signed in" detail="Cookies are kept when the app closes">
  <Switch checked />
</SettingRow>
<SettingRow label="Server"><Input value="git.example.org" /></SettingRow>
<SettingRow label="Pull">
  <Segmented
    bind:value={pull}
    label="How to pull"
    items={[
      { value: 'merge', label: 'Merge' },
      { value: 'rebase', label: 'Rebase' },
    ]}
  />
</SettingRow>
