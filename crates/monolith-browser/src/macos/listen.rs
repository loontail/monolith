//! Who listens on this machine: every process's TCP sockets in the listening state (libproc) and,
//! of a process, when it started, its program and its arguments. Nothing is connected to and no
//! memory of another process is read; a process of another user is not looked at (the system
//! refuses most of it anyway).

use std::ffi::{c_int, c_void};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;

use crate::engine::{EngineError, EngineResult};
use crate::listen::{Listener, ProcessFacts};

/// How often a list may grow while it is read.
const TRIES: usize = 4;
/// The most processes and descriptors that are read.
const MAX_PIDS: usize = 1 << 16;
const MAX_FDS: usize = 1 << 16;

// `struct socket_fdinfo` of <sys/proc_info.h>: the same on arm64 and x86_64.
const SOCKET_FDINFO_SIZE: usize = 792;
const SOI_FAMILY: usize = 184;
const SOI_KIND: usize = 256;
const INSI_LPORT: usize = 268;
const INSI_VFLAG: usize = 288;
const INSI_LADDR: usize = 312;
const TCPSI_STATE: usize = 344;
const PROC_PIDFDSOCKETINFO: c_int = 3;
const SOCKINFO_TCP: i32 = 2;
const TSI_S_LISTEN: i32 = 1;
const INI_IPV4: u8 = 1;
const INI_IPV6: u8 = 2;

/// WebKit's own processes: never a server of the user's.
const ENGINE_SERVICE: &str = "/WebKit.framework/";

fn uid() -> u32 {
    // SAFETY: no arguments, always succeeds.
    unsafe { libc::getuid() }
}

/// The processes there are now.
fn pids() -> EngineResult<Vec<c_int>> {
    let mut size = 1024usize;
    for _ in 0..=TRIES {
        let mut buf: Vec<c_int> = vec![0; size];
        let bytes =
            c_int::try_from(size * size_of::<c_int>()).map_err(|_| EngineError::Os("too many processes".into()))?;
        // SAFETY: the buffer holds `bytes` bytes.
        let n = unsafe { libc::proc_listallpids(buf.as_mut_ptr().cast::<c_void>(), bytes) };
        let n = usize::try_from(n).map_err(|_| EngineError::Os("the processes cannot be listed".into()))?;
        if n < size {
            buf.truncate(n);
            return Ok(buf);
        }
        if size >= MAX_PIDS {
            break;
        }
        size *= 2;
    }
    Err(EngineError::Os("the processes change all the time".into()))
}

/// A process's open descriptors (`None`: gone, or not ours to look at).
fn descriptors(pid: c_int) -> Option<Vec<libc::proc_fdinfo>> {
    let one = size_of::<libc::proc_fdinfo>();
    let mut count = 64usize;
    for _ in 0..=TRIES {
        let mut buf: Vec<libc::proc_fdinfo> = vec![libc::proc_fdinfo { proc_fd: 0, proc_fdtype: 0 }; count];
        let bytes = c_int::try_from(count * one).ok()?;
        // SAFETY: the buffer holds `bytes` bytes of `proc_fdinfo`.
        let n = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, buf.as_mut_ptr().cast(), bytes) };
        let n = usize::try_from(n).ok().filter(|n| *n > 0)? / one;
        if n < count {
            buf.truncate(n);
            return Some(buf);
        }
        if count >= MAX_FDS {
            return Some(buf);
        }
        count *= 4;
    }
    None
}

fn i32_at(b: &[u8], at: usize) -> Option<i32> {
    Some(i32::from_ne_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

/// The port of a TCP socket that listens on this machine's own address, or on all of them.
pub(crate) fn listening_port(info: &[u8]) -> Option<u16> {
    let family = i32_at(info, SOI_FAMILY)?;
    if i32_at(info, SOI_KIND)? != SOCKINFO_TCP || i32_at(info, TCPSI_STATE)? != TSI_S_LISTEN {
        return None;
    }
    if family != libc::AF_INET && family != libc::AF_INET6 {
        return None;
    }
    let addr: [u8; 16] = info.get(INSI_LADDR..INSI_LADDR + 16)?.try_into().ok()?;
    let own = match *info.get(INSI_VFLAG)? {
        // An IPv4 address is the last four bytes (`in4in6_addr`).
        v if v & INI_IPV4 != 0 && v & INI_IPV6 == 0 => {
            let v4 = Ipv4Addr::new(addr[12], addr[13], addr[14], addr[15]);
            v4.is_loopback() || v4.is_unspecified()
        }
        _ => {
            let v6 = Ipv6Addr::from(addr);
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback() || v4.is_unspecified())
        }
    };
    // The port is kept in network order in the low half of an int.
    let raw = i32_at(info, INSI_LPORT)?;
    let port = u16::from_be(u16::try_from(raw & 0xFFFF).ok()?);
    (own && port != 0).then_some(port)
}

/// What listens on this machine's own address, or on all of them, in processes of this user.
pub fn listeners() -> EngineResult<Vec<Listener>> {
    let mut out = Vec::new();
    let me = uid();
    for pid in pids()? {
        let Ok(pid_u32) = u32::try_from(pid) else { continue };
        if pid <= 0 || bsd_info(pid).is_none_or(|i| i.pbi_uid != me) {
            continue;
        }
        let Some(fds) = descriptors(pid) else { continue };
        for fd in fds.iter().filter(|f| f.proc_fdtype == libc::PROX_FDTYPE_SOCKET as u32) {
            let mut info = [0u8; SOCKET_FDINFO_SIZE];
            let size = c_int::try_from(SOCKET_FDINFO_SIZE).unwrap_or(c_int::MAX);
            // SAFETY: the buffer holds a whole `socket_fdinfo`.
            let n =
                unsafe { libc::proc_pidfdinfo(pid, fd.proc_fd, PROC_PIDFDSOCKETINFO, info.as_mut_ptr().cast(), size) };
            if usize::try_from(n).ok() != Some(SOCKET_FDINFO_SIZE) {
                continue;
            }
            if let Some(port) = listening_port(&info) {
                out.push(Listener { port, pid: pid_u32 });
            }
        }
    }
    out.sort_unstable();
    out.dedup();
    Ok(out)
}

fn bsd_info(pid: c_int) -> Option<libc::proc_bsdinfo> {
    // SAFETY: all zeros is a valid `proc_bsdinfo` (numbers and byte arrays).
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = c_int::try_from(size_of::<libc::proc_bsdinfo>()).ok()?;
    // SAFETY: the buffer is one `proc_bsdinfo`.
    let n = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, (&raw mut info).cast(), size) };
    (n == size).then_some(info)
}

/// When a process of this user started, in microseconds since 1970.
fn started_of(info: &libc::proc_bsdinfo) -> u64 {
    info.pbi_start_tvsec.saturating_mul(1_000_000).saturating_add(info.pbi_start_tvusec)
}

/// When a process started; `None`: it is gone, or another user's.
pub fn process_started(pid: u32) -> Option<u64> {
    let info = bsd_info(c_int::try_from(pid).ok()?).filter(|i| i.pbi_uid == uid())?;
    Some(started_of(&info))
}

fn image(pid: c_int) -> Option<PathBuf> {
    let mut buf = vec![0u8; 4 * libc::MAXPATHLEN as usize];
    let size = u32::try_from(buf.len()).ok()?;
    // SAFETY: the buffer holds `size` bytes.
    let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), size) };
    let n = usize::try_from(n).ok().filter(|n| *n > 0)?;
    buf.truncate(n);
    use std::os::unix::ffi::OsStringExt;
    Some(PathBuf::from(std::ffi::OsString::from_vec(buf)))
}

/// A process's arguments (`KERN_PROCARGS2`: their count, the program's path, then the arguments,
/// each ending in a NUL, then the environment, which is not read).
fn arguments(pid: c_int) -> Option<Vec<String>> {
    let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    let mut size: libc::size_t = 0;
    // SAFETY: asks for the size only.
    let r = unsafe { libc::sysctl(mib.as_mut_ptr(), 3, std::ptr::null_mut(), &mut size, std::ptr::null_mut(), 0) };
    if r != 0 || size == 0 || size > (4 << 20) {
        return None;
    }
    let mut buf = vec![0u8; size];
    // SAFETY: the buffer holds `size` bytes.
    let r = unsafe { libc::sysctl(mib.as_mut_ptr(), 3, buf.as_mut_ptr().cast(), &mut size, std::ptr::null_mut(), 0) };
    if r != 0 {
        return None;
    }
    buf.truncate(size);
    parse_arguments(&buf)
}

/// The arguments in a `KERN_PROCARGS2` block.
pub(crate) fn parse_arguments(buf: &[u8]) -> Option<Vec<String>> {
    let argc = usize::try_from(i32_at(buf, 0)?).ok()?;
    let mut rest = buf.get(4..)?;
    // The program's path, then NULs up to the first argument.
    let path_end = rest.iter().position(|b| *b == 0)?;
    rest = &rest[path_end..];
    let start = rest.iter().position(|b| *b != 0)?;
    rest = &rest[start..];
    let mut out = Vec::with_capacity(argc.min(4096));
    for part in rest.split(|b| *b == 0).take(argc) {
        out.push(String::from_utf8_lossy(part).into_owned());
    }
    (out.len() == argc).then_some(out)
}

/// The arguments as one command line, in words the host reads back: a word with a space or a
/// quote is quoted, and a quote in it is `\"`.
pub(crate) fn command_line(args: &[String]) -> String {
    let word = |a: &String| {
        if !a.is_empty() && !a.chars().any(|c| c.is_whitespace() || c == '"') {
            return a.clone();
        }
        format!("\"{}\"", a.replace('"', "\\\""))
    };
    args.iter().map(word).collect::<Vec<_>>().join(" ")
}

/// The facts of a process; `None` also for one of the engine's.
pub fn process_facts(pid: u32) -> Option<ProcessFacts> {
    let pid = c_int::try_from(pid).ok()?;
    let info = bsd_info(pid).filter(|i| i.pbi_uid == uid())?;
    let image = image(pid)?;
    if image.to_string_lossy().contains(ENGINE_SERVICE) {
        return None;
    }
    let command_line = arguments(pid).map(|a| command_line(&a)).unwrap_or_default();
    Some(ProcessFacts { started: started_of(&info), image, command_line })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::net::{TcpListener, UdpSocket};

    use super::*;

    #[test]
    fn a_listener_of_this_process_is_found_and_others_are_not() {
        let mine = std::process::id();
        let local = TcpListener::bind("127.0.0.1:0").unwrap();
        let six = TcpListener::bind("[::1]:0").unwrap();
        let udp = UdpSocket::bind("127.0.0.1:0").unwrap();
        let ports = |l: &[Listener]| l.iter().filter(|l| l.pid == mine).map(|l| l.port).collect::<Vec<u16>>();
        let now = ports(&listeners().unwrap());
        assert!(now.contains(&local.local_addr().unwrap().port()), "{now:?}");
        assert!(now.contains(&six.local_addr().unwrap().port()), "{now:?}");
        assert!(!now.contains(&udp.local_addr().unwrap().port()), "UDP does not listen");
        // A connection that was accepted is no listener.
        let port = local.local_addr().unwrap().port();
        let _client = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        let (_server, peer) = local.accept().unwrap();
        assert!(!ports(&listeners().unwrap()).contains(&peer.port()));
        drop(local);
        assert!(!ports(&listeners().unwrap()).contains(&port), "closed");
    }

    #[test]
    fn this_process_has_facts_and_a_gone_one_has_none() {
        let facts = process_facts(std::process::id()).unwrap();
        assert_eq!(facts.image, std::env::current_exe().unwrap().canonicalize().unwrap());
        assert!(facts.command_line.contains("monolith_browser"), "{}", facts.command_line);
        assert_eq!(process_started(std::process::id()), Some(facts.started));
        assert!(facts.started > 1_600_000_000_000_000, "microseconds since 1970");
        // launchd is root's.
        assert_eq!(process_facts(1), None);
        assert_eq!(process_started(1), None);
        assert_eq!(process_facts(u32::MAX), None);
    }

    #[test]
    fn arguments_are_read_as_the_kernel_writes_them() {
        let mut block = 3i32.to_ne_bytes().to_vec();
        block.extend_from_slice(b"/usr/bin/node\0\0\0\0node\0/a b/server.js\0--port=3000\0PATH=/bin\0");
        let args = parse_arguments(&block).unwrap();
        assert_eq!(args, ["node", "/a b/server.js", "--port=3000"]);
        assert_eq!(command_line(&args), r#"node "/a b/server.js" --port=3000"#);
        assert_eq!(command_line(&[r#"say "hi""#.to_string(), String::new()]), r#""say \"hi\"" """#);
        assert_eq!(parse_arguments(&[1, 0]), None);
        let mut short = 5i32.to_ne_bytes().to_vec();
        short.extend_from_slice(b"/x\0x\0");
        assert_eq!(parse_arguments(&short), None);
    }

    #[test]
    fn a_socket_record_is_read_at_its_offsets() {
        let record = |family: i32, kind: i32, state: i32, vflag: u8, addr: [u8; 16], port: u16| {
            let mut b = [0u8; SOCKET_FDINFO_SIZE];
            b[SOI_FAMILY..SOI_FAMILY + 4].copy_from_slice(&family.to_ne_bytes());
            b[SOI_KIND..SOI_KIND + 4].copy_from_slice(&kind.to_ne_bytes());
            b[TCPSI_STATE..TCPSI_STATE + 4].copy_from_slice(&state.to_ne_bytes());
            b[INSI_VFLAG] = vflag;
            b[INSI_LADDR..INSI_LADDR + 16].copy_from_slice(&addr);
            let raw = i32::from(port.to_be());
            b[INSI_LPORT..INSI_LPORT + 4].copy_from_slice(&raw.to_ne_bytes());
            b
        };
        let v4 = |a: [u8; 4]| {
            let mut x = [0u8; 16];
            x[12..].copy_from_slice(&a);
            x
        };
        let any = [0u8; 16];
        let lo6 = Ipv6Addr::LOCALHOST.octets();
        let (inet, inet6) = (libc::AF_INET, libc::AF_INET6);
        assert_eq!(
            listening_port(&record(inet, SOCKINFO_TCP, TSI_S_LISTEN, INI_IPV4, v4([127, 0, 0, 1]), 5173)),
            Some(5173)
        );
        assert_eq!(
            listening_port(&record(inet, SOCKINFO_TCP, TSI_S_LISTEN, INI_IPV4, v4([0, 0, 0, 0]), 8080)),
            Some(8080)
        );
        assert_eq!(listening_port(&record(inet6, SOCKINFO_TCP, TSI_S_LISTEN, INI_IPV6, lo6, 3000)), Some(3000));
        assert_eq!(
            listening_port(&record(inet6, SOCKINFO_TCP, TSI_S_LISTEN, INI_IPV6 | INI_IPV4, any, 3001)),
            Some(3001)
        );
        // Another machine's address, a connection, a UDP socket.
        assert_eq!(listening_port(&record(inet, SOCKINFO_TCP, TSI_S_LISTEN, INI_IPV4, v4([192, 168, 1, 2]), 80)), None);
        assert_eq!(listening_port(&record(inet, SOCKINFO_TCP, 4, INI_IPV4, v4([127, 0, 0, 1]), 80)), None);
        assert_eq!(listening_port(&record(inet, 1, TSI_S_LISTEN, INI_IPV4, v4([127, 0, 0, 1]), 80)), None);
        assert_eq!(listening_port(&[0u8; 10]), None);
    }
}
