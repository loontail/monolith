//! Site approvals (D4, L14; browser.md §4.2; docs/design/browser.md "Site approvals"): the
//! data model W5-01 and W5-02 enforce for every agent tool.
//!
//! - An approval is per identity, per origin and per scope (read or act), and lasts once, for
//!   one chat, or always.
//! - **The permission mode is not an input.** Nothing here takes one, so Auto, Plan, "don't
//!   ask" and bypass change nothing (D4: "required in every permission mode, bypass included").
//! - Only a [`BrowserClick`] grants or revokes; agents can only ask ([`Access::NeedsApproval`]).
//! - An approval never opens what [`UrlPolicy`] refuses: vendor hosts, the app's own hosts and
//!   ports, other schemes. Such an origin cannot be granted, and the check comes first.
//! - A chat's own dev servers (session-local ports) and local pages need no approval; every
//!   other loopback port, private host and public site does.
//!
//! The book is in memory. Storing `always` approvals (a table, Settings › Browser) is W5-02;
//! [`SiteApproval`] is the row.

use std::collections::BTreeSet;

use monolith_core::{RequestId, SessionId, Timestamp};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::grant::BrowserClick;
use crate::identity::Identity;
use crate::policy::{BlockReason, RequestKind, SiteClass, TabScope, UrlPolicy};

/// `scheme://host[:port]` of an http or https address, in ASCII (punycode).
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct SiteOrigin(String);

impl SiteOrigin {
    pub fn of(url: &Url) -> Option<SiteOrigin> {
        matches!(url.scheme(), "http" | "https").then(|| SiteOrigin(url.origin().ascii_serialization()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// What an agent may do on the site. Acting includes reading.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// Navigate, snapshot, text, screenshot, console, network, wait, hover, scroll.
    Read,
    /// Click, type, press, select, fill, dialogs.
    Act,
}

/// How long an approval lasts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "chat", rename_all = "camelCase")]
pub enum Lifetime {
    /// One tool call of the chat it was asked for.
    Once(SessionId),
    /// Until the chat closes.
    Chat(SessionId),
    /// Until revoked, for every chat of the identity.
    Always,
}

impl Lifetime {
    fn chat(&self) -> Option<&SessionId> {
        match self {
            Lifetime::Once(c) | Lifetime::Chat(c) => Some(c),
            Lifetime::Always => None,
        }
    }
}

/// The id of an approval within one book.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct ApprovalId(pub u64);

/// One approval.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SiteApproval {
    pub id: ApprovalId,
    pub identity: Identity,
    pub origin: SiteOrigin,
    pub scope: Scope,
    pub lifetime: Lifetime,
    /// The agent may act here while the pane is hidden (L14).
    pub while_hidden: bool,
    pub granted_at: Timestamp,
    pub last_used: Option<Timestamp>,
    /// The card it was granted on.
    pub card: Option<RequestId>,
}

/// What the user grants on a card.
#[derive(Clone, Debug)]
pub struct NewApproval {
    pub identity: Identity,
    pub url: Url,
    pub scope: Scope,
    pub lifetime: Lifetime,
    pub while_hidden: bool,
    pub card: Option<RequestId>,
}

/// Why an approval cannot be granted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum GrantError {
    #[error("this address can never be approved: {}", .0.as_str())]
    Blocked(BlockReason),
    #[error("only a website can be approved")]
    NotASite,
}

/// One agent request.
#[derive(Clone, Copy, Debug)]
pub struct AgentRequest<'a> {
    pub identity: &'a Identity,
    pub chat: &'a SessionId,
    /// The address the tab shows, or the one to navigate to.
    pub url: &'a Url,
    pub scope: Scope,
    /// The host of the tab when it is a local page.
    pub local_page: Option<&'a str>,
    /// The pane is hidden (its tab is not on screen).
    pub hidden: bool,
    /// Ports of this chat's own servers (a dev server Monolith started, a listener in the
    /// chat's job).
    pub own_ports: &'a BTreeSet<u16>,
}

/// What an agent request gets.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Access {
    /// The chat's own server or a local page.
    SessionLocal,
    /// This approval covers it.
    Approved(ApprovalId),
    /// A card has to ask the user first.
    NeedsApproval { origin: SiteOrigin, class: SiteClass, scope: Scope },
    /// An approval covers the site, but not acting while the pane is hidden.
    PaneHidden,
    /// Never: whatever was approved, whatever the permission mode.
    Blocked(BlockReason),
}

/// The approvals of one app run.
#[derive(Debug, Default)]
pub struct ApprovalBook {
    approvals: Vec<SiteApproval>,
    next: u64,
}

impl ApprovalBook {
    /// A book with stored `always` approvals (the chat and once ones never outlive a run).
    pub fn with_stored(stored: Vec<SiteApproval>) -> ApprovalBook {
        let approvals: Vec<SiteApproval> = stored.into_iter().filter(|a| a.lifetime == Lifetime::Always).collect();
        let next = approvals.iter().map(|a| a.id.0 + 1).max().unwrap_or(0);
        ApprovalBook { approvals, next }
    }

    pub fn list(&self) -> &[SiteApproval] {
        &self.approvals
    }

    /// The user's click on a card grants an approval. A wider approval of the same origin and
    /// lifetime replaces the narrower one.
    pub fn grant(
        &mut self,
        _click: &BrowserClick,
        policy: &UrlPolicy,
        new: NewApproval,
        now: Timestamp,
    ) -> Result<ApprovalId, GrantError> {
        let class = policy.check_url(&new.url, RequestKind::Page, TabScope::Web).map_err(GrantError::Blocked)?;
        let origin = SiteOrigin::of(&new.url).ok_or(GrantError::NotASite)?;
        if matches!(class, SiteClass::Blank | SiteClass::Inline | SiteClass::LocalPage) {
            return Err(GrantError::NotASite);
        }
        let id = ApprovalId(self.next);
        self.next += 1;
        self.approvals.retain(|a| {
            !(a.identity == new.identity
                && a.origin == origin
                && a.lifetime == new.lifetime
                && a.scope <= new.scope
                && (new.while_hidden || !a.while_hidden))
        });
        self.approvals.push(SiteApproval {
            id,
            identity: new.identity,
            origin,
            scope: new.scope,
            lifetime: new.lifetime,
            while_hidden: new.while_hidden,
            granted_at: now,
            last_used: None,
            card: new.card,
        });
        Ok(id)
    }

    /// The user's click revokes an approval.
    pub fn revoke(&mut self, _click: &BrowserClick, id: ApprovalId) -> bool {
        let before = self.approvals.len();
        self.approvals.retain(|a| a.id != id);
        self.approvals.len() != before
    }

    /// A chat closed: its once and chat approvals end.
    pub fn chat_closed(&mut self, chat: &SessionId) {
        self.approvals.retain(|a| a.lifetime.chat() != Some(chat));
    }

    /// An identity's data was cleared, or its profile is gone: its approvals end.
    pub fn identity_cleared(&mut self, identity: &Identity) {
        self.approvals.retain(|a| &a.identity != identity);
    }

    /// What `request` gets (nothing is used up).
    pub fn access(&self, policy: &UrlPolicy, request: &AgentRequest<'_>) -> Access {
        let scope = match request.local_page {
            Some(host) => TabScope::Local { host, web: &[] },
            None => TabScope::Web,
        };
        let class = match policy.check_url(request.url, RequestKind::Page, scope) {
            Ok(class) => class,
            Err(reason) => return Access::Blocked(reason),
        };
        match class {
            SiteClass::LocalPage | SiteClass::Blank => return Access::SessionLocal,
            SiteClass::Inline => return Access::Blocked(BlockReason::Scheme),
            SiteClass::Loopback
                if request.url.port_or_known_default().is_some_and(|p| request.own_ports.contains(&p)) =>
            {
                return Access::SessionLocal;
            }
            SiteClass::Private | SiteClass::External if policy.managed.external_tools_off => {
                return Access::Blocked(BlockReason::Managed);
            }
            SiteClass::Loopback | SiteClass::Private | SiteClass::External => {}
        }
        let Some(origin) = SiteOrigin::of(request.url) else { return Access::Blocked(BlockReason::Scheme) };
        let mut hidden_only = false;
        for a in &self.approvals {
            let covers = &a.identity == request.identity
                && a.origin == origin
                && a.scope >= request.scope
                && a.lifetime.chat().is_none_or(|c| c == request.chat);
            if !covers {
                continue;
            }
            if request.hidden && request.scope == Scope::Act && !a.while_hidden {
                hidden_only = true;
                continue;
            }
            return Access::Approved(a.id);
        }
        if hidden_only { Access::PaneHidden } else { Access::NeedsApproval { origin, class, scope: request.scope } }
    }

    /// [`ApprovalBook::access`], and the approval is used: its time is kept and a once
    /// approval ends.
    pub fn use_access(&mut self, policy: &UrlPolicy, request: &AgentRequest<'_>, now: Timestamp) -> Access {
        let access = self.access(policy, request);
        if let Access::Approved(id) = access {
            if let Some(a) = self.approvals.iter_mut().find(|a| a.id == id) {
                a.last_used = Some(now);
            }
            self.approvals.retain(|a| a.id != id || !matches!(a.lifetime, Lifetime::Once(_)));
        }
        access
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::BrowserProfileId;

    use super::*;
    use crate::policy::ManagedBrowser;

    const NOW: Timestamp = Timestamp(1_000);

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn work() -> Identity {
        Identity::Profile(BrowserProfileId::new("work1234"))
    }

    fn click() -> BrowserClick {
        BrowserClick::clicked("test")
    }

    fn new(u: &str, scope: Scope, lifetime: Lifetime) -> NewApproval {
        NewApproval { identity: work(), url: url(u), scope, lifetime, while_hidden: false, card: None }
    }

    struct Ask {
        identity: Identity,
        chat: SessionId,
        own: BTreeSet<u16>,
        hidden: bool,
    }

    impl Default for Ask {
        fn default() -> Ask {
            Ask { identity: work(), chat: SessionId::new("c1"), own: BTreeSet::from([5173]), hidden: false }
        }
    }

    impl Ask {
        fn access(&self, book: &ApprovalBook, policy: &UrlPolicy, u: &str, scope: Scope) -> Access {
            let u = url(u);
            book.access(
                policy,
                &AgentRequest {
                    identity: &self.identity,
                    chat: &self.chat,
                    url: &u,
                    scope,
                    local_page: None,
                    hidden: self.hidden,
                    own_ports: &self.own,
                },
            )
        }
    }

    fn needs(access: &Access) -> bool {
        matches!(access, Access::NeedsApproval { .. })
    }

    #[test]
    fn every_site_but_the_chats_own_servers_needs_an_approval() {
        let (book, policy, ask) = (ApprovalBook::default(), UrlPolicy::default(), Ask::default());
        for u in ["http://localhost:5173/", "http://127.0.0.1:5173/x", "http://app.localhost:5173/", "about:blank"] {
            assert_eq!(ask.access(&book, &policy, u, Scope::Act), Access::SessionLocal, "{u}");
        }
        for (u, class) in [
            ("http://localhost:3000/", SiteClass::Loopback),
            ("http://192.168.0.1/", SiteClass::Private),
            ("https://example.com/", SiteClass::External),
            // A public host on the dev server's port is not the dev server.
            ("http://example.com:5173/", SiteClass::External),
        ] {
            match ask.access(&book, &policy, u, Scope::Read) {
                Access::NeedsApproval { class: c, scope: Scope::Read, .. } => assert_eq!(c, class, "{u}"),
                other => panic!("{u}: {other:?}"),
            }
        }
    }

    #[test]
    fn an_approval_covers_its_identity_origin_scope_and_chat_only() {
        let policy = UrlPolicy::default();
        let mut book = ApprovalBook::default();
        let chat = Lifetime::Chat(SessionId::new("c1"));
        let id = book.grant(&click(), &policy, new("https://example.com/a", Scope::Read, chat), NOW).unwrap();
        let ask = Ask::default();
        assert_eq!(ask.access(&book, &policy, "https://example.com/b?x", Scope::Read), Access::Approved(id));
        assert!(needs(&ask.access(&book, &policy, "https://example.com/", Scope::Act)), "read is not act");
        for other in ["http://example.com/", "https://example.com:8443/", "https://www.example.com/"] {
            assert!(needs(&ask.access(&book, &policy, other, Scope::Read)), "{other} is another origin");
        }
        let other_chat = Ask { chat: SessionId::new("c2"), ..Ask::default() };
        assert!(needs(&other_chat.access(&book, &policy, "https://example.com/", Scope::Read)));
        for identity in [Identity::Private, Identity::Profile(BrowserProfileId::new("home1234"))] {
            let other = Ask { identity, ..Ask::default() };
            assert!(needs(&other.access(&book, &policy, "https://example.com/", Scope::Read)));
        }
        book.chat_closed(&SessionId::new("c1"));
        assert!(book.list().is_empty());
    }

    #[test]
    fn acting_includes_reading_and_a_wider_grant_replaces_the_narrower() {
        let policy = UrlPolicy::default();
        let mut book = ApprovalBook::default();
        book.grant(&click(), &policy, new("https://example.com/", Scope::Read, Lifetime::Always), NOW).unwrap();
        let act =
            book.grant(&click(), &policy, new("https://example.com/", Scope::Act, Lifetime::Always), NOW).unwrap();
        assert_eq!(book.list().len(), 1);
        let ask = Ask::default();
        assert_eq!(ask.access(&book, &policy, "https://example.com/", Scope::Read), Access::Approved(act));
        assert!(book.revoke(&click(), act));
        assert!(!book.revoke(&click(), act));
        assert!(needs(&ask.access(&book, &policy, "https://example.com/", Scope::Read)));
    }

    #[test]
    fn once_is_used_up_and_use_is_recorded() {
        let policy = UrlPolicy::default();
        let mut book = ApprovalBook::default();
        let chat = SessionId::new("c1");
        let once = Lifetime::Once(chat.clone());
        let id = book.grant(&click(), &policy, new("https://example.com/", Scope::Act, once), NOW).unwrap();
        let u = url("https://example.com/");
        let own = BTreeSet::new();
        let identity = work();
        let request = AgentRequest {
            identity: &identity,
            chat: &chat,
            url: &u,
            scope: Scope::Act,
            local_page: None,
            hidden: false,
            own_ports: &own,
        };
        assert_eq!(book.use_access(&policy, &request, Timestamp(2)), Access::Approved(id));
        assert!(needs(&book.use_access(&policy, &request, Timestamp(3))));
        let always = new("https://example.com/", Scope::Act, Lifetime::Always);
        let id = book.grant(&click(), &policy, always, NOW).unwrap();
        assert_eq!(book.use_access(&policy, &request, Timestamp(4)), Access::Approved(id));
        assert_eq!(book.list()[0].last_used, Some(Timestamp(4)));
    }

    #[test]
    fn nothing_the_policy_refuses_can_be_granted_or_reached() {
        let policy = UrlPolicy { app_ports: BTreeSet::from([1420]), ..UrlPolicy::default() };
        let mut book = ApprovalBook::default();
        let ask = Ask { own: BTreeSet::from([1420, 5173]), ..Ask::default() };
        for (u, reason) in [
            ("https://claude.ai/", BlockReason::Vendor),
            ("https://auth.openai.com/", BlockReason::Vendor),
            ("http://tauri.localhost/", BlockReason::AppHost),
            // Even when a chat claims the app's port as its own.
            ("http://localhost:1420/", BlockReason::AppPort),
            ("file:///C:/x", BlockReason::Scheme),
            ("https://user:pw@example.com/", BlockReason::Credentials),
            ("https://0123.monolith.test/", BlockReason::LocalPage),
        ] {
            let refused = book.grant(&click(), &policy, new(u, Scope::Act, Lifetime::Always), NOW);
            assert_eq!(refused, Err(GrantError::Blocked(reason)), "{u}");
            assert_eq!(ask.access(&book, &policy, u, Scope::Read), Access::Blocked(reason), "{u}");
        }
        let blank = book.grant(&click(), &policy, new("about:blank", Scope::Act, Lifetime::Always), NOW);
        assert_eq!(blank, Err(GrantError::NotASite));
        // A stored row for such an origin (a tampered database) opens nothing either.
        let stored = SiteApproval {
            id: ApprovalId(7),
            identity: work(),
            origin: SiteOrigin("https://claude.ai".into()),
            scope: Scope::Act,
            lifetime: Lifetime::Always,
            while_hidden: true,
            granted_at: NOW,
            last_used: None,
            card: None,
        };
        let book = ApprovalBook::with_stored(vec![stored]);
        assert_eq!(ask.access(&book, &policy, "https://claude.ai/", Scope::Read), Access::Blocked(BlockReason::Vendor));
    }

    #[test]
    fn acting_while_hidden_needs_its_own_permission() {
        let policy = UrlPolicy::default();
        let mut book = ApprovalBook::default();
        let approve = new("https://example.com/", Scope::Act, Lifetime::Always);
        let id = book.grant(&click(), &policy, approve.clone(), NOW).unwrap();
        let hidden = Ask { hidden: true, ..Ask::default() };
        assert_eq!(hidden.access(&book, &policy, "https://example.com/", Scope::Act), Access::PaneHidden);
        assert_eq!(hidden.access(&book, &policy, "https://example.com/", Scope::Read), Access::Approved(id));
        assert_eq!(hidden.access(&book, &policy, "http://localhost:5173/", Scope::Act), Access::SessionLocal);
        let allowed = NewApproval { while_hidden: true, ..approve.clone() };
        let id = book.grant(&click(), &policy, allowed, NOW).unwrap();
        assert_eq!(book.list().len(), 1, "the hidden one replaces it");
        assert_eq!(hidden.access(&book, &policy, "https://example.com/", Scope::Act), Access::Approved(id));
        // A later grant without it does not take it away: that is a revoke.
        book.grant(&click(), &policy, approve, NOW).unwrap();
        assert_eq!(hidden.access(&book, &policy, "https://example.com/", Scope::Act), Access::Approved(id));
    }

    #[test]
    fn managed_policy_wins_over_approvals() {
        let open = UrlPolicy::default();
        let mut book = ApprovalBook::default();
        for u in ["https://example.com/", "http://192.168.0.1/", "http://localhost:3000/"] {
            book.grant(&click(), &open, new(u, Scope::Act, Lifetime::Always), NOW).unwrap();
        }
        let ask = Ask::default();
        for managed in [
            ManagedBrowser { block_external: true, external_tools_off: false },
            ManagedBrowser { block_external: false, external_tools_off: true },
        ] {
            let policy = UrlPolicy { managed, ..UrlPolicy::default() };
            for u in ["https://example.com/", "http://192.168.0.1/"] {
                assert_eq!(
                    ask.access(&book, &policy, u, Scope::Read),
                    Access::Blocked(BlockReason::Managed),
                    "{u} {managed:?}"
                );
            }
            assert!(matches!(ask.access(&book, &policy, "http://localhost:3000/", Scope::Act), Access::Approved(_)));
            assert_eq!(ask.access(&book, &policy, "http://localhost:5173/", Scope::Act), Access::SessionLocal);
        }
    }

    #[test]
    fn local_pages_are_session_local_and_go_nowhere_else() {
        let (book, policy) = (ApprovalBook::default(), UrlPolicy::default());
        let host = "0123456789abcdef.monolith.test";
        let (chat, identity, own) = (SessionId::new("c1"), Identity::LocalPages, BTreeSet::from([5173]));
        let ask = |u: &str| {
            let u = url(u);
            book.access(
                &policy,
                &AgentRequest {
                    identity: &identity,
                    chat: &chat,
                    url: &u,
                    scope: Scope::Act,
                    local_page: Some(host),
                    hidden: true,
                    own_ports: &own,
                },
            )
        };
        assert_eq!(ask(&format!("https://{host}/index.html")), Access::SessionLocal);
        assert_eq!(ask("http://localhost:5173/"), Access::Blocked(BlockReason::Offline));
        assert_eq!(ask("https://example.com/"), Access::Blocked(BlockReason::Offline));
    }

    #[test]
    fn only_always_approvals_come_back_and_ids_stay_unique() {
        let policy = UrlPolicy::default();
        let mut book = ApprovalBook::default();
        for (u, lifetime) in [
            ("https://a.example/", Lifetime::Always),
            ("https://b.example/", Lifetime::Chat(SessionId::new("c1"))),
            ("https://c.example/", Lifetime::Once(SessionId::new("c1"))),
        ] {
            book.grant(&click(), &policy, new(u, Scope::Read, lifetime), NOW).unwrap();
        }
        let text = serde_json::to_string(book.list()).unwrap();
        let stored: Vec<SiteApproval> = serde_json::from_str(&text).unwrap();
        let mut again = ApprovalBook::with_stored(stored);
        assert_eq!(again.list().len(), 1);
        let old = again.list()[0].id;
        let id = again.grant(&click(), &policy, new("https://d.example/", Scope::Read, Lifetime::Always), NOW).unwrap();
        assert_ne!(id, old);
        again.identity_cleared(&work());
        assert!(again.list().is_empty());
    }

    /// D4: the decision has no permission mode to look at.
    #[test]
    fn the_permission_mode_is_not_an_input() {
        let text = include_str!("approvals.rs");
        let code: String = text.lines().filter(|l| !l.trim_start().starts_with("//")).collect();
        let code = code.split("mod tests").next().unwrap();
        for word in ["permission_mode", "PermissionMode", "bypass", "acceptEdits"] {
            assert!(!code.contains(word), "{word}");
        }
    }
}
