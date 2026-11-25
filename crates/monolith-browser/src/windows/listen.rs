//! Who listens on this machine: the system's table of TCP listeners and, of a process, when it
//! started, its program and its command line. Nothing is connected to, no process is opened with
//! more than the limited query right, and none of its memory is read.

use std::net::{Ipv4Addr, Ipv6Addr};

use windows::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR};
use windows::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
};
use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6};

use super::process::Facts;
use crate::engine::{EngineError, EngineResult};
use crate::listen::{Listener, ProcessFacts};

/// The engine's own processes: never a server of the user's.
const ENGINE_IMAGE: &str = "msedgewebview2.exe";
/// How often the table may grow while it is read.
const TRIES: usize = 4;
/// The largest table that is read.
const MAX_TABLE: u32 = 16 << 20;

/// What listens on this machine's own address, or on all of them.
pub fn listeners() -> EngineResult<Vec<Listener>> {
    let v4 = table(u32::from(AF_INET.0))?;
    let v6 = table(u32::from(AF_INET6.0))?;
    let v4 = rows::<MIB_TCPROW_OWNER_PID>(&v4)
        .filter(|r| is_own_v4(Ipv4Addr::from(r.dwLocalAddr.to_ne_bytes())))
        .map(|r| Listener { port: port(r.dwLocalPort), pid: r.dwOwningPid });
    let v6 = rows::<MIB_TCP6ROW_OWNER_PID>(&v6)
        .filter(|r| is_own_v6(Ipv6Addr::from(r.ucLocalAddr)))
        .map(|r| Listener { port: port(r.dwLocalPort), pid: r.dwOwningPid });
    let mut out: Vec<Listener> = v4.chain(v6).collect();
    out.sort_unstable();
    out.dedup();
    Ok(out)
}

/// When a process started; `None`: it is gone, or another user's.
pub fn process_started(pid: u32) -> Option<u64> {
    Facts::of(pid)?.started()
}

/// The facts of a process; `None` also for one of the engine's.
pub fn process_facts(pid: u32) -> Option<ProcessFacts> {
    let facts = Facts::of(pid)?;
    let (started, image) = (facts.started()?, facts.image()?);
    if image.file_name().is_some_and(|n| n.eq_ignore_ascii_case(ENGINE_IMAGE)) {
        return None;
    }
    Some(ProcessFacts { started, image, command_line: facts.command_line().unwrap_or_default() })
}

fn is_own_v4(address: Ipv4Addr) -> bool {
    address.is_loopback() || address.is_unspecified()
}

fn is_own_v6(address: Ipv6Addr) -> bool {
    address.is_loopback() || address.is_unspecified() || address.to_ipv4_mapped().is_some_and(is_own_v4)
}

/// The low word, in network order.
fn port(raw: u32) -> u16 {
    let [high, low, ..] = raw.to_ne_bytes();
    u16::from_be_bytes([high, low])
}

/// The table of the listeners of an address family, as the system writes it: their number, then
/// the rows.
fn table(family: u32) -> EngineResult<Vec<u32>> {
    let mut size = 0u32;
    let mut buf: Vec<u32> = Vec::new();
    for _ in 0..=TRIES {
        let at = if buf.is_empty() { None } else { Some(buf.as_mut_ptr().cast()) };
        // SAFETY: the buffer holds `size` bytes (none at first).
        let code = unsafe { GetExtendedTcpTable(at, &mut size, false, family, TCP_TABLE_OWNER_PID_LISTENER, 0) };
        if code == NO_ERROR.0 {
            return Ok(buf);
        }
        if code != ERROR_INSUFFICIENT_BUFFER.0 || size > MAX_TABLE {
            return Err(EngineError::Os(format!("the listeners cannot be read ({code})")));
        }
        // It may grow until the next call.
        size += 1024;
        buf = vec![0; (size as usize).div_ceil(4)];
    }
    Err(EngineError::Os("the listeners change all the time".into()))
}

/// The rows of a table. `T` is a row of 32-bit numbers and bytes, without padding.
fn rows<T: Copy>(table: &[u32]) -> impl Iterator<Item = T> {
    let words = size_of::<T>() / 4;
    let (count, rest) = table.split_first().map_or((0, table), |(n, rest)| (*n as usize, rest));
    rest.chunks_exact(words).take(count).map(|row| {
        // SAFETY: the chunk is as long as a row, and aligned as its 32-bit numbers are.
        unsafe { row.as_ptr().cast::<T>().read_unaligned() }
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::net::{TcpListener, UdpSocket};

    use super::*;

    #[test]
    fn ports_are_in_network_order() {
        assert_eq!(port(u32::from_ne_bytes([0x1f, 0x90, 0, 0])), 8080);
        // What is above the low word says nothing.
        assert_eq!(port(u32::from_ne_bytes([0x14, 0x35, 0xff, 0xff])), 5173);
    }

    #[test]
    fn a_table_that_is_cut_has_fewer_rows() {
        let row = |pid| MIB_TCPROW_OWNER_PID { dwOwningPid: pid, ..Default::default() };
        let words = |pid: u32| [0, 0, 0, 0, 0, pid];
        let mut table = vec![3];
        table.extend(words(7));
        table.extend(words(8));
        assert_eq!(rows::<MIB_TCPROW_OWNER_PID>(&table).collect::<Vec<_>>(), [row(7), row(8)]);
        table.extend(words(9));
        table.extend(words(10));
        assert_eq!(rows::<MIB_TCPROW_OWNER_PID>(&table).count(), 3);
        assert_eq!(rows::<MIB_TCPROW_OWNER_PID>(&[]).count(), 0);
        assert_eq!(size_of::<MIB_TCP6ROW_OWNER_PID>(), 56);
    }

    /// This process listens on this machine's own address, of either family. Never on all of them
    /// (`only_this_machines_addresses_count` has those): the system's firewall would ask the user
    /// about the test, and keep a rule for it.
    #[test]
    fn own_listeners_are_listed() {
        let v4 = TcpListener::bind("127.0.0.1:0").unwrap();
        // A machine without IPv6 has no such address.
        let open: Vec<TcpListener> = std::iter::once(v4).chain(TcpListener::bind("[::1]:0").ok()).collect();
        let of = |l: &TcpListener| Listener { port: l.local_addr().unwrap().port(), pid: std::process::id() };
        let now = listeners().unwrap();
        for l in &open {
            assert_eq!(now.iter().filter(|x| **x == of(l)).count(), 1, "{:?}", l.local_addr());
        }
        // A UDP socket is no listener, and neither is one that closed.
        let udp = UdpSocket::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let gone: Vec<Listener> = open.iter().map(of).collect();
        drop(open);
        let now = listeners().unwrap();
        assert!(!now.iter().any(|x| x.port == udp && x.pid == std::process::id()));
        assert!(gone.iter().all(|g| !now.contains(g)));
    }

    /// A listener on the network's address only is nothing to open on this machine's.
    #[test]
    fn only_this_machines_addresses_count() {
        for own in ["127.0.0.1", "127.8.9.10", "0.0.0.0"] {
            assert!(is_own_v4(own.parse().unwrap()), "{own}");
        }
        for other in ["192.168.1.5", "10.0.0.1", "169.254.1.1", "255.255.255.255"] {
            assert!(!is_own_v4(other.parse().unwrap()), "{other}");
        }
        for own in ["::1", "::", "::ffff:127.0.0.1", "::ffff:0.0.0.0"] {
            assert!(is_own_v6(own.parse().unwrap()), "{own}");
        }
        for other in ["fe80::1", "2001:db8::1", "::ffff:192.168.1.5"] {
            assert!(!is_own_v6(other.parse().unwrap()), "{other}");
        }
    }

    #[test]
    fn facts_are_of_a_process_that_runs() {
        let own = process_facts(std::process::id()).unwrap();
        assert_eq!(own.image, std::env::current_exe().unwrap());
        assert_eq!(process_started(std::process::id()), Some(own.started));
        assert!(process_facts(0).is_none() && process_started(0).is_none());
    }
}
