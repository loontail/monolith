//! The Git hosts of a development run (README.md): an HTTPS server on 127.0.0.1 that answers as
//! the hosts do for the tokens the stand-ins handed out. It prints one line, `{"port": …,
//! "ca": "<base64 DER>"}`, and serves until its stdin ends (the app that started it ended).

use std::io::Read;

use base64::Engine as _;

fn main() {
    let fixture = fake_git_tools::host::HostFixture::with_fakes();
    let ca = base64::engine::general_purpose::STANDARD.encode(&fixture.ca_der);
    println!(r#"{{"port":{},"ca":"{ca}"}}"#, fixture.port);
    let mut rest = Vec::new();
    let _ = std::io::stdin().read_to_end(&mut rest);
}
