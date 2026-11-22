//! Integration tests against the real bridge server on 127.0.0.1 (port of the
//! spikes/bridge-probe selftest checks).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod client;
mod connections;
mod decisions;
mod limits;
mod logging;
mod otlp;
mod security;
mod traffic;
