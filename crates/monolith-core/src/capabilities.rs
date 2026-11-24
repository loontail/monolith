//! Providers, transports, policy and capability flags (brief 6.3, Appendix C).

use serde::{Deserialize, Serialize};

use crate::ids::ProviderId;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum TransportKind {
    /// The vendor's interactive TUI in a pseudo console (default, brief 4.2).
    Pty,
    /// Structured stdio JSON (e.g. `claude -p` stream-json; opt-in, brief 4.4).
    StreamJson,
    /// A long-lived app server (e.g. `codex app-server`, Appendix C).
    AppServer,
    /// Agent Client Protocol (Appendix C).
    Acp,
}

/// How a vendor bills a transport, from the provider policy (brief 6.3).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BillingSurface {
    Interactive,
    Programmatic,
    Unknown,
}

/// Who owns sign-in: always the vendor CLI (hard constraint 2).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum AuthOwner {
    VendorCli,
}

/// Monolith's access to vendor credentials: always forbidden (hard constraint 2).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CredentialAccess {
    Forbidden,
}

/// What a provider can do; UI and core branch on these, never on vendor names.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub profiles: bool,
    pub subagents: bool,
    pub background_work: bool,
    pub interactions: bool,
    /// A chat can continue in a new linked chat of the same account ("Branch chat", W3-12).
    /// Continuing in another account is `AgentAdapter::fork_into` (W4-09).
    pub fork: bool,
    pub resume: bool,
    pub rate_limits: bool,
    pub structured_chat: bool,
}

/// Side channels that are live for one session (every channel is optional, brief 4.2).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LiveChannels {
    pub hooks: bool,
    pub mod_events: bool,
    pub statusline: bool,
    pub otel: bool,
    pub osc7501: bool,
}

/// Vendor policy encoded per provider (brief 6.3, Appendix C).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ProviderPolicy {
    pub auth_owner: AuthOwner,
    pub credential_access: CredentialAccess,
    /// Billing surface per transport the provider supports.
    pub surfaces: Vec<(TransportKind, BillingSurface)>,
}

impl ProviderPolicy {
    pub fn surface(&self, transport: TransportKind) -> BillingSurface {
        self.surfaces.iter().find(|(t, _)| *t == transport).map(|(_, s)| *s).unwrap_or(BillingSurface::Unknown)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ProviderInfo {
    pub id: ProviderId,
    /// Plain-text vendor name shown next to a neutral glyph (hard constraint 6).
    pub name: String,
    pub transports: Vec<TransportKind>,
    pub capabilities: Capabilities,
    pub policy: ProviderPolicy,
}
