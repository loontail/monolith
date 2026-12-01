//! monolith-hosts: the interfaces of Git hosts over HTTPS.
//!
//! - [`client`]: the one client: HTTPS only, the same host on redirects, caps on size and time,
//!   never a vendor's host, the user's own proxy.
//! - [`user`]: who a sign-in is, by the host's answer.
//! - [`pulls`]: the open pull requests of a repository; [`create`]: a new repository for
//!   Publish and Add a remote, and who may own it; [`repos`]: the repositories a sign-in reaches,
//!   and the one a fork was made of.
//! - [`avatars`]: the pictures of commits' authors, for the graph.
//!
//! A token reaches this crate inside a [`monolith_git::credential::Secret`] for one call, and
//! leaves it in an `Authorization` header only. Nothing here is reachable from a bridge endpoint
//! or an agent; every request is for what the app's own views show or the user asks for: a host
//! row's check, the lists and searches of Add a remote and Clone, pull requests, the authors'
//! pictures of the commits a Git view shows. None needs a click first.

pub mod avatars;
pub mod client;
pub mod create;
pub mod pulls;
pub mod repos;
pub mod user;

pub use client::{Answer, Auth, Client, HostError};
pub use user::{api_base, current_user};
