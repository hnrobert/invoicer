/**
 * The injection key by which a SettingsShell hands its sticky footer to the
 * SettingsSaveBars inside it: the bar teleports there and so is exactly as
 * wide as the content column.
 */
export const SETTINGS_FOOTER: InjectionKey<Ref<HTMLElement | null>> =
  Symbol("settings-footer");
