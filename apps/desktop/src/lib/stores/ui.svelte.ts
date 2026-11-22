// View state of the window: which view, which dock panes, the palette, sidebar filters.

export type View = 'sessions' | 'settings';
export type SettingsSection =
  | 'profiles'
  | 'vendors'
  | 'projectRules'
  | 'notifications'
  | 'appearance'
  | 'performance'
  | 'integrations'
  | 'experimental'
  | 'about';
export type Pane = 'changes' | 'files' | 'plan' | 'tasks' | 'usage' | 'terminal';
export type Filter = 'account' | 'vendor' | 'status';

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  'profiles',
  'vendors',
  'projectRules',
  'notifications',
  'appearance',
  'performance',
  'integrations',
  'experimental',
  'about',
];
export const PANES: readonly Pane[] = ['changes', 'files', 'plan', 'tasks', 'usage', 'terminal'];
export const FILTERS: readonly Filter[] = ['account', 'vendor', 'status'];

export class UiStore {
  view = $state<View>('sessions');
  section = $state<SettingsSection>('appearance');
  /** Open dock panes, in the order they were opened. */
  panes = $state<Pane[]>([]);
  paletteOpen = $state(false);
  search = $state('');
  filters = $state<Record<Filter, boolean>>({ account: false, vendor: false, status: false });

  isPaneOpen(pane: Pane): boolean {
    return this.panes.includes(pane);
  }

  togglePane(pane: Pane): void {
    this.panes = this.isPaneOpen(pane) ? this.panes.filter((p) => p !== pane) : [...this.panes, pane];
  }

  openSettings(section?: SettingsSection): void {
    if (section) this.section = section;
    this.view = 'settings';
    this.paletteOpen = false;
  }

  closeSettings(): void {
    this.view = 'sessions';
  }

  toggleFilter(filter: Filter): void {
    this.filters[filter] = !this.filters[filter];
  }
}
