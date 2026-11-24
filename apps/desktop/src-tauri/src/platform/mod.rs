//! OS glue behind a small, portable surface. Windows is the supported platform; the
//! other targets only keep the crate compiling until they are ported (brief 1).

#[cfg(windows)]
mod windows;

#[cfg(windows)]
pub use self::windows::{
    Hive, explicit_app_user_model_id, is_protected, local_app_data, open_folder, open_url, pick_folder, pick_save_file,
    protect_dir, registry_value_exists,
};

#[cfg(not(windows))]
mod fallback {
    use std::io;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    /// Owner-only permissions stand in for the Windows DACL.
    pub fn protect_dir(dir: &Path) -> io::Result<()> {
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
    }

    pub fn is_protected(dir: &Path) -> io::Result<bool> {
        Ok(std::fs::metadata(dir)?.permissions().mode() & 0o077 == 0)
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
}

#[cfg(not(windows))]
pub use fallback::{
    Hive, explicit_app_user_model_id, is_protected, local_app_data, open_folder, open_url, pick_folder, pick_save_file,
    protect_dir, registry_value_exists,
};
