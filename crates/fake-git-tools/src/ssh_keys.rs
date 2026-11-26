//! Host keys of the SSH stand-ins: a valid Ed25519 public key made from a host's name, and the
//! keys `$HOME/.ssh/known_hosts` has for a host.

use base64::Engine as _;

/// `<name> ssh-ed25519 <key>`: the same key for the same host every time.
pub fn key_line(name: &str, host: &str) -> String {
    let mut point = [0u8; 32];
    for (i, b) in host.bytes().cycle().take(32 * 3).enumerate() {
        point[i % 32] = point[i % 32].wrapping_mul(31).wrapping_add(b).wrapping_add(i as u8);
    }
    let mut blob = Vec::new();
    blob.extend_from_slice(&11u32.to_be_bytes());
    blob.extend_from_slice(b"ssh-ed25519");
    blob.extend_from_slice(&32u32.to_be_bytes());
    blob.extend_from_slice(&point);
    format!("{name} ssh-ed25519 {}", base64::engine::general_purpose::STANDARD.encode(blob))
}

/// The keys (`type key`) `known_hosts` has for `name`.
pub fn known_keys(name: &str) -> Vec<String> {
    let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) else { return Vec::new() };
    let file = std::path::Path::new(&home).join(".ssh").join("known_hosts");
    let text = std::fs::read_to_string(file).unwrap_or_default();
    text.lines()
        .filter_map(|l| {
            let mut words = l.split_whitespace();
            let names = words.next()?;
            names.split(',').any(|n| n == name).then(|| words.take(2).collect::<Vec<_>>().join(" "))
        })
        .collect()
}
