// How the app lives beside the window (ADR 0027): "Open when Windows starts" as the system has it,
// "Keep working in the tray", and whether Windows shows the app's notifications at all. The switches
// show what the system says: a refused change leaves them where they were, with the reason.

import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { AutostartView, NotificationsState, SettingsPage } from '$lib/runtime/types';
import type { SettingsStore } from './settings.svelte';

export class WindowOptionsStore {
  /** "Open when Windows starts"; null until the system answered, or where it has no such entry. */
  autostart = $state.raw<AutostartView | null>(null);
  /** Why the last change of it was refused, or why it cannot be read; until the next answer. */
  autostartError = $state<string | null>(null);
  /** A change of it is on its way. */
  autostartBusy = $state(false);
  /** The system answered (or refused) once. */
  loaded = $state(false);
  /** Whether Windows shows the app's notifications; null until it answered. */
  notifications = $state<NotificationsState | null>(null);
  readonly #rt: () => Runtime;
  readonly #settings: Pick<SettingsStore, 'keepInTray' | 'setKeepInTray'>;

  constructor(rt: () => Runtime, settings: Pick<SettingsStore, 'keepInTray' | 'setKeepInTray'>) {
    this.#rt = rt;
    this.#settings = settings;
  }

  get keepInTray(): boolean {
    return this.#settings.keepInTray;
  }

  setKeepInTray(on: boolean): Promise<boolean> {
    return this.#settings.setKeepInTray(on);
  }

  /** Reads what the system has (when the rows show, and again when the user comes back to them). */
  async load(): Promise<void> {
    const [autostart, status] = await Promise.all([
      call(() => this.#rt().lifetime.autostart()),
      call(() => this.#rt().attention.status()),
    ]);
    this.loaded = true;
    if (status.status === 'ok') this.notifications = status.data;
    // A change that went out meanwhile says it better.
    if (this.autostartBusy) return;
    if (autostart.status === 'ok') {
      this.autostart = autostart.data;
      this.autostartError = null;
    } else {
      this.autostart = null;
      this.autostartError = autostart.error.code === 'unsupported' ? null : autostart.error.message;
    }
  }

  /** The user's switch. */
  async setAutostart(on: boolean): Promise<void> {
    if (this.autostartBusy) return;
    this.autostartBusy = true;
    const result = await call(() => this.#rt().lifetime.setAutostart(on));
    this.autostartBusy = false;
    if (result.status === 'ok') {
      this.autostart = result.data;
      this.autostartError = null;
    } else this.autostartError = result.error.message;
  }

  /** A page of Windows' own Settings, on the user's click. */
  async openSettings(page: SettingsPage): Promise<void> {
    await call(() => this.#rt().attention.openSettings(page));
  }
}
