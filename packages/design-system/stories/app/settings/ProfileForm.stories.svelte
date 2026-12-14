<script module lang="ts">
  // A browser profile's row while it is edited, or the new one at the foot of Settings > Browser
  // profiles (the app's ProfileForm): its name, its mark (the pencil opens the icon editor), Cancel
  // and Save; what the core refuses stands under the name.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProfileForm from '$lib/components/settings/browser/ProfileForm.svelte';
  import Card from './Card.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProfileForm',
    component: ProfileForm,
    parameters: { mocks: 'ref', start: false },
  });

  const used = [
    { color: '#2f6fd0', name: 'Work' },
    { color: '#b03f8e', name: 'Personal' },
  ];
  const look = { color: '#3f9b6b', glyph: 'initial', emoji: null, letters: null } as const;
  const saved = async () => null;
  const refused = async () => 'A profile of this name exists';
</script>

<Story name="Edit" asChild>
  <Card><ProfileForm label="Research" {look} {used} onsave={saved} oncancel={() => {}} /></Card>
</Story>
<Story name="New" asChild>
  <Card><ProfileForm label="" {look} {used} onsave={saved} oncancel={() => {}} /></Card>
</Story>
<Story name="Refused" asChild play={pressOn('[data-story-form] button[type="submit"]')}>
  <div data-story-form>
    <Card><ProfileForm label="Work" {look} {used} onsave={refused} oncancel={() => {}} /></Card>
  </div>
</Story>
<Story name="A long name" asChild>
  <Card>
    <ProfileForm
      label="A profile with a name far longer than the row has room for"
      {look}
      {used}
      onsave={saved}
      oncancel={() => {}}
    />
  </Card>
</Story>
