//! monolith-hosts: the interfaces of Git hosts over HTTPS.
//!
//! - [`client`]: the one client: HTTPS only, the same host on redirects, caps on size and time,
//!   never a vendor's host (hard constraint 12), the user's own proxy.
//! - [`user`]: who a sign-in is, by the host's answer.
//! - [`pulls`]: the open pull requests of a repository; [`create`]: a new repository for
//!   Publish, and who may own it.
//! - [`avatars`]: the pictures of commits' authors, for the graph.
//!
//! A token reaches this crate inside a [`monolith_git::credential::Secret`] for one call, and
//! leaves it in an `Authorization` header only. Nothing here is reachable from a bridge endpoint
//! or an agent; every request is the user's click, the check of a host row the user opened, or
//! the authors' pictures of the commits a Git view shows.

pub mod avatars;
pub mod client;
pub mod create;
pub mod pulls;
pub mod user;

pub use client::{Answer, Auth, Client, HostError};
pub use user::{api_base, current_user, gitea_no_reply};
