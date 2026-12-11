// Storybook's own window: dark, named for the design system, no news of its versions.

import { addons } from 'storybook/manager-api';
import { create } from 'storybook/theming';

addons.setConfig({
  theme: create({ base: 'dark', brandTitle: 'Monolith design system' }),
  enableShortcuts: true,
  showToolbar: true,
});
