//! OS glue behind a small, portable surface: `windows.rs` and `macos.rs`. Other targets only
//! keep the crate compiling until they are ported.

#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "macos")]
pub use self::macos::{
    Hive, ask_yes_no, delete_credentials, delete_registry_value, explicit_app_user_model_id, has_material, in_front,
    is_plain_file, is_protected, keychain_delete, keychain_read, keychain_write, local_app_data, material_under_page,
    open_folder, open_settings_page, open_url, pick_folder, pick_save_file, protect_dir, reduces_transparency,
    registry_binary, registry_string, registry_value_exists, set_registry_string, set_restored_place, to_front,
    wsl_distribution,
};
#[cfg(target_os = "macos")]
pub use self::macos::{
    LoginItem, etc_shells, focus_view, login_item, login_shell, relaunch, reveal, save_file_in, set_login_item,
};

#[cfg(windows)]
pub use self::windows::{
    Hive, ask_yes_no, delete_credentials, delete_registry_value, explicit_app_user_model_id, has_material, in_front,
    is_plain_file, is_protected, keychain_delete, keychain_read, keychain_write, local_app_data, material_under_page,
    open_folder, open_settings_page, open_url, pick_folder, pick_save_file, protect_dir, reduces_transparency,
    registry_binary, registry_string, registry_value_exists, set_registry_string, set_restored_place, small_icon_size,
    to_front, wsl_distribution,
};

/// The pages of the system's own settings app that Monolith can open (fixed addresses).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SettingsPage {
    Notifications,
    StartupApps,
}

/// The two registry keys of the current user behind "Open when Windows starts" (autostart.rs);
/// Monolith writes no other key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub enum StartupKey {
    /// The commands Windows starts at sign-in.
    Run,
    /// Whether Windows may start them (Task Manager's and Settings' own switch).
    Approved,
}

#[cfg(not(any(windows, target_os = "macos")))]
mod fallback {
    use std::io;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    use super::{SettingsPage, StartupKey};

    fn unsupported<T>(what: &str) -> io::Result<T> {
        Err(io::Error::new(io::ErrorKind::Unsupported, format!("{what} is not ported to this platform yet")))
    }

    /// Owner-only permissions stand in for the Windows DACL.
    pub fn protect_dir(dir: &Path) -> io::Result<()> {
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
    }

    pub fn is_protected(dir: &Path) -> io::Result<bool> {
        Ok(std::fs::metadata(dir)?.permissions().mode() & 0o077 == 0)
    }

    /// A regular file that is no link.
    pub fn is_plain_file(path: &Path) -> bool {
        std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file())
    }

    pub fn local_app_data() -> Option<PathBuf> {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local").join("share")))
    }

    pub fn open_url(_url: &str) -> io::Result<()> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "opening links is not ported to this platform yet"))
    }

    pub fn pick_folder(_owner: isize, _title: &str) -> io::Result<Option<PathBuf>> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "the folder picker is not ported to this platform yet"))
    }

    pub fn pick_save_file(
        _owner: isize,
        _title: &str,
        _default_name: &str,
        _types: (&str, &str),
        _extension: &str,
    ) -> io::Result<Option<PathBuf>> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "the save dialog is not ported to this platform yet"))
    }

    pub fn open_folder(_dir: &Path) -> io::Result<()> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "opening folders is not ported to this platform yet"))
    }

    /// There is no registry; nothing is ever set.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum Hive {
        LocalMachine,
        CurrentUser,
    }

    pub fn registry_value_exists(_hive: Hive, _key: &str, _name: &str) -> io::Result<bool> {
        Ok(false)
    }

    pub fn explicit_app_user_model_id() -> Option<String> {
        None
    }

    pub fn open_settings_page(_page: SettingsPage) -> io::Result<()> {
        unsupported("opening the system's settings")
    }

    pub fn wsl_distribution() -> io::Result<Option<String>> {
        unsupported("WSL")
    }

    pub fn login_shell() -> io::Result<PathBuf> {
        unsupported("the user's login shell")
    }

    pub fn etc_shells() -> io::Result<String> {
        unsupported("the list of shells")
    }

    pub fn registry_string(_key: StartupKey, _name: &str) -> io::Result<Option<String>> {
        unsupported("starting with the system")
    }

    pub fn registry_binary(_key: StartupKey, _name: &str) -> io::Result<Option<Vec<u8>>> {
        unsupported("starting with the system")
    }

    pub fn set_registry_string(_key: StartupKey, _name: &str, _value: &str) -> io::Result<()> {
        unsupported("starting with the system")
    }

    pub fn delete_registry_value(_key: StartupKey, _name: &str) -> io::Result<()> {
        unsupported("starting with the system")
    }

    pub fn small_icon_size() -> io::Result<u32> {
        unsupported("the size of the notification area's icons")
    }

    pub fn to_front(_window: isize) -> io::Result<bool> {
        unsupported("bringing a window to the front")
    }

    pub fn set_restored_place(_window: isize, _x: i32, _y: i32, _width: u32, _height: u32) -> io::Result<()> {
        unsupported("the place a maximized window goes back to")
    }

    pub fn in_front(_window: isize) -> io::Result<bool> {
        unsupported("asking which window is in front")
    }

    pub fn ask_yes_no(_owner: isize, _title: &str, _question: &str) -> io::Result<bool> {
        unsupported("a dialog of the system's own")
    }

    pub fn delete_credentials(_prefix: &str) -> io::Result<usize> {
        unsupported("removing a Git profile's entries of the system's credential store")
    }

    pub fn keychain_read(_name: &str) -> io::Result<Option<Vec<u8>>> {
        unsupported("reading Monolith's own entries of the system's key store")
    }

    pub fn keychain_write(_name: &str, _value: &[u8]) -> io::Result<()> {
        unsupported("keeping Monolith's own entries in the system's key store")
    }

    pub fn keychain_delete(_name: &str) -> io::Result<bool> {
        unsupported("removing Monolith's own entries of the system's key store")
    }

    /// No material is put under a window here.
    pub fn has_material() -> bool {
        false
    }

    pub fn material_under_page(_window: &tauri::WebviewWindow, _page_drawn: bool) -> io::Result<()> {
        unsupported("the system's material under the window")
    }

    pub fn reduces_transparency() -> io::Result<bool> {
        unsupported("asking whether the system reduces transparency")
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub use fallback::{
    Hive, ask_yes_no, delete_credentials, delete_registry_value, etc_shells, explicit_app_user_model_id, has_material,
    in_front, is_plain_file, is_protected, keychain_delete, keychain_read, keychain_write, local_app_data, login_shell,
    material_under_page, open_folder, open_settings_page, open_url, pick_folder, pick_save_file, protect_dir,
    reduces_transparency, registry_binary, registry_string, registry_value_exists, set_registry_string,
    set_restored_place, small_icon_size, to_front, wsl_distribution,
};
