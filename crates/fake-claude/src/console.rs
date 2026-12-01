//! Console modes for the interactive mode. On Windows, when stdin is a console (a real
//! console or a ConPTY pseudo console), input goes raw with VT input
//! (`ENABLE_VIRTUAL_TERMINAL_INPUT`, no line input, no echo, no processed Ctrl+C) and
//! stdout gets VT processing. On Unix, when stdin is a terminal (a pseudo terminal
//! included), input goes raw the same way (no line editing, no echo, Ctrl+C as the byte 0x03
//! instead of SIGINT, no flow control or CR translation); output processing stays. Pipes are
//! left alone. The previous modes are restored on drop.

pub struct Guard {
    #[cfg(windows)]
    input: Option<(windows::Win32::Foundation::HANDLE, windows::Win32::System::Console::CONSOLE_MODE)>,
    #[cfg(windows)]
    output: Option<(windows::Win32::Foundation::HANDLE, windows::Win32::System::Console::CONSOLE_MODE)>,
    /// The terminal's settings before `enter`.
    #[cfg(unix)]
    input: Option<libc::termios>,
}

impl Guard {
    pub fn stdin_is_console(&self) -> bool {
        #[cfg(any(windows, unix))]
        {
            self.input.is_some()
        }
        #[cfg(not(any(windows, unix)))]
        {
            false
        }
    }
}

/// True when stdin is a console (a real or pseudo console), without changing its mode.
pub fn stdin_is_console() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::System::Console::{GetConsoleMode, GetStdHandle, STD_INPUT_HANDLE};
        // SAFETY: a mode query on this process's standard input; `mode` is a valid out-pointer.
        unsafe {
            let Ok(h) = GetStdHandle(STD_INPUT_HANDLE) else { return false };
            let mut mode = Default::default();
            GetConsoleMode(h, &mut mode).is_ok()
        }
    }
    #[cfg(not(windows))]
    {
        use std::io::IsTerminal;
        std::io::stdin().is_terminal()
    }
}

#[cfg(unix)]
pub fn enter() -> Guard {
    // SAFETY: all-zero is a valid termios, which tcgetattr fills for this process's stdin.
    let mut saved: libc::termios = unsafe { std::mem::zeroed() };
    // SAFETY: as above; fails when stdin is no terminal.
    if unsafe { libc::tcgetattr(libc::STDIN_FILENO, &raw mut saved) } == -1 {
        return Guard { input: None };
    }
    let mut raw = saved;
    raw.c_lflag &= !(libc::ICANON | libc::ECHO | libc::ISIG | libc::IEXTEN);
    raw.c_iflag &= !(libc::IXON | libc::ICRNL | libc::INLCR | libc::IGNCR | libc::BRKINT | libc::ISTRIP);
    raw.c_cc[libc::VMIN] = 1;
    raw.c_cc[libc::VTIME] = 0;
    // SAFETY: sets the terminal of this process's stdin from a valid termios.
    if unsafe { libc::tcsetattr(libc::STDIN_FILENO, libc::TCSANOW, &raw const raw) } == -1 {
        return Guard { input: None };
    }
    Guard { input: Some(saved) }
}

#[cfg(unix)]
impl Drop for Guard {
    fn drop(&mut self) {
        if let Some(saved) = self.input.take() {
            // SAFETY: restores the settings read in `enter` on the same terminal.
            unsafe { libc::tcsetattr(libc::STDIN_FILENO, libc::TCSANOW, &raw const saved) };
        }
    }
}

#[cfg(windows)]
pub fn enter() -> Guard {
    use windows::Win32::System::Console::{
        ENABLE_ECHO_INPUT, ENABLE_LINE_INPUT, ENABLE_PROCESSED_INPUT, ENABLE_PROCESSED_OUTPUT,
        ENABLE_VIRTUAL_TERMINAL_INPUT, ENABLE_VIRTUAL_TERMINAL_PROCESSING, GetConsoleMode, GetStdHandle,
        STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, SetConsoleCtrlHandler, SetConsoleMode,
    };
    let mut g = Guard { input: None, output: None };
    // SAFETY: plain Win32 console calls on this process's standard handles; `mode` is a
    // valid out-pointer for the duration of each call.
    unsafe {
        if let Ok(h) = GetStdHandle(STD_INPUT_HANDLE) {
            let mut mode = Default::default();
            if GetConsoleMode(h, &mut mode).is_ok() {
                let raw = (mode & !(ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT | ENABLE_PROCESSED_INPUT))
                    | ENABLE_VIRTUAL_TERMINAL_INPUT;
                if SetConsoleMode(h, raw).is_ok() {
                    g.input = Some((h, mode));
                }
                // Ctrl+C arrives as 0x03 input; never as a signal that kills the TUI.
                let _ = SetConsoleCtrlHandler(None, true);
            }
        }
        if let Ok(h) = GetStdHandle(STD_OUTPUT_HANDLE) {
            let mut mode = Default::default();
            if GetConsoleMode(h, &mut mode).is_ok()
                && SetConsoleMode(h, mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING).is_ok()
            {
                g.output = Some((h, mode));
            }
        }
    }
    g
}

#[cfg(not(any(windows, unix)))]
pub fn enter() -> Guard {
    Guard {}
}

#[cfg(windows)]
impl Drop for Guard {
    fn drop(&mut self) {
        use windows::Win32::System::Console::SetConsoleMode;
        // SAFETY: restores the modes read in `enter` on the same handles.
        unsafe {
            if let Some((h, m)) = self.input.take() {
                let _ = SetConsoleMode(h, m);
            }
            if let Some((h, m)) = self.output.take() {
                let _ = SetConsoleMode(h, m);
            }
        }
    }
}
