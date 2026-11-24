//! Per-worktree port ranges (amendments §6.7, BG-55): a Dardanus design with no CLI
//! equivalent. Each worktree gets [`BLOCK`] ports of its own in [`FIRST`]..=[`LAST`];
//! its chats get the first one as `PORT` (Desktop's `PORT` convention) and the range as
//! `DARDANUS_PORT_RANGE`. A block is skipped when it overlaps another worktree's or a
//! port in it cannot be bound on 127.0.0.1 right now: Windows refuses ports it has
//! excluded (Hyper-V and WinNAT reservations) with an access error, and ports in use
//! fail too.

use dardanus_core::PortRange;

pub const FIRST: u16 = 41_000;
pub const LAST: u16 = 48_999;
pub const BLOCK: u16 = 10;

/// The first free block: not overlapping `taken`, and every port `usable`.
pub fn pick(taken: &[PortRange], usable: &dyn Fn(u16) -> bool) -> Option<PortRange> {
    let mut start = FIRST;
    while u32::from(start) + u32::from(BLOCK) - 1 <= u32::from(LAST) {
        let candidate = PortRange { start, count: BLOCK };
        if !taken.iter().any(|t| t.overlaps(&candidate)) && (start..start + BLOCK).all(usable) {
            return Some(candidate);
        }
        start += BLOCK;
    }
    None
}

/// True when the port can be bound on 127.0.0.1 now (not excluded by the OS, not in use).
pub fn bindable(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

/// The child-environment pairs of a range: `PORT` and `DARDANUS_PORT_RANGE=<start>-<end>`.
pub fn env_pairs(range: &PortRange) -> Vec<(String, String)> {
    vec![
        ("PORT".to_string(), range.start.to_string()),
        ("DARDANUS_PORT_RANGE".to_string(), format!("{}-{}", range.start, range.end())),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_skip_taken_and_reserved_ports() {
        let all = |_: u16| true;
        assert_eq!(pick(&[], &all), Some(PortRange { start: FIRST, count: BLOCK }));
        let taken = [PortRange { start: FIRST, count: BLOCK }, PortRange { start: FIRST + 15, count: 1 }];
        assert_eq!(pick(&taken, &all), Some(PortRange { start: FIRST + 20, count: BLOCK }));
        // An OS-reserved range covering the next blocks (as Hyper-V reserves them).
        let reserved = |p: u16| !(FIRST + 20..FIRST + 45).contains(&p);
        assert_eq!(pick(&taken, &reserved), Some(PortRange { start: FIRST + 50, count: BLOCK }));
        assert_eq!(pick(&[], &|_| false), None);
        let env = env_pairs(&PortRange { start: 41_020, count: 10 });
        assert_eq!(env[0], ("PORT".to_string(), "41020".to_string()));
        assert_eq!(env[1].1, "41020-41029");
    }
}
