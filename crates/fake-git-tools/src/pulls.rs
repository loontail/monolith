//! What the stand-in hosts answer about pull requests and the owners of a new repository: two open
//! requests per repository, as the design's picture has them ("#57 Git hunks" in review, "#55
//! Usage ring" approved), in each host's own shape. Repositories are never made by a stand-in:
//! what git would push to is no stand-in.

/// GitHub's GraphQL answer.
pub fn github() -> String {
    r#"{"data":{"repository":{"pullRequests":{"nodes":[
{"number":57,"title":"Git hunks","url":"https://github.com/sreed/atlas/pull/57","isDraft":false,"reviewDecision":"REVIEW_REQUIRED","mergeable":"MERGEABLE","headRefName":"task/git-hunks","updatedAt":"2026-11-25T09:40:00Z","isCrossRepository":false,"author":{"login":"kim"},"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"SUCCESS"}}}]}},
{"number":55,"title":"Usage ring","url":"https://github.com/sreed/atlas/pull/55","isDraft":false,"reviewDecision":"APPROVED","mergeable":"MERGEABLE","headRefName":"task/usage-ring","updatedAt":"2026-11-25T08:10:00Z","isCrossRepository":false,"author":{"login":"sreed"},"commits":{"nodes":[]}}
]}}}}"#
        .to_string()
}

/// GitLab's merge requests.
pub fn gitlab() -> String {
    r#"[
{"iid":57,"title":"Git hunks","draft":false,"detailed_merge_status":"not_approved","source_branch":"task/git-hunks","source_project_id":1,"target_project_id":1,"web_url":"https://gitlab.example.invalid/acme/atlas/-/merge_requests/57","updated_at":"2026-11-25T09:40:00Z","author":{"username":"kim"}},
{"iid":55,"title":"Usage ring","draft":false,"detailed_merge_status":"mergeable","source_branch":"task/usage-ring","source_project_id":1,"target_project_id":1,"web_url":"https://gitlab.example.invalid/acme/atlas/-/merge_requests/55","updated_at":"2026-11-25T08:10:00Z","author":{"username":"sreed"}}
]"#
    .to_string()
}

/// Bitbucket Cloud's pull requests.
pub fn bitbucket() -> String {
    r#"{"values":[
{"id":57,"title":"Git hunks","draft":false,"updated_on":"2026-11-25T09:40:00+00:00","author":{"nickname":"kim"},"source":{"branch":{"name":"task/git-hunks"},"repository":{"full_name":"acme/atlas"}},"destination":{"repository":{"full_name":"acme/atlas"}},"links":{"html":{"href":"https://bitbucket.org/acme/atlas/pull-requests/57"}},"participants":[]},
{"id":55,"title":"Usage ring","draft":false,"updated_on":"2026-11-25T08:10:00+00:00","author":{"nickname":"sreed"},"source":{"branch":{"name":"task/usage-ring"},"repository":{"full_name":"acme/atlas"}},"destination":{"repository":{"full_name":"acme/atlas"}},"links":{"html":{"href":"https://bitbucket.org/acme/atlas/pull-requests/55"}},"participants":[{"approved":true,"state":"approved"}]}
]}"#
    .to_string()
}

/// Gitea's and Forgejo's pull requests.
pub fn gitea() -> String {
    r#"[
{"number":57,"title":"Git hunks","html_url":"https://codeberg.org/acme/atlas/pulls/57","draft":false,"mergeable":true,"updated_at":"2026-11-25T09:40:00Z","user":{"login":"kim"},"head":{"ref":"task/git-hunks","repo":{"full_name":"acme/atlas"}},"base":{"repo":{"full_name":"acme/atlas"}}},
{"number":55,"title":"Usage ring","html_url":"https://codeberg.org/acme/atlas/pulls/55","draft":false,"mergeable":true,"updated_at":"2026-11-25T08:10:00Z","user":{"login":"sreed"},"head":{"ref":"task/usage-ring","repo":{"full_name":"acme/atlas"}},"base":{"repo":{"full_name":"acme/atlas"}}}
]"#
    .to_string()
}

/// The reviews of a Gitea pull request.
pub fn gitea_reviews(number: &str) -> String {
    if number == "55" { r#"[{"state":"APPROVED"}]"#.to_string() } else { "[]".to_string() }
}

/// Azure DevOps' pull requests.
pub fn azure() -> String {
    r#"{"count":2,"value":[
{"pullRequestId":57,"title":"Git hunks","isDraft":false,"mergeStatus":"succeeded","creationDate":"2026-11-25T09:40:00Z","sourceRefName":"refs/heads/task/git-hunks","createdBy":{"displayName":"Kim"},"reviewers":[]},
{"pullRequestId":55,"title":"Usage ring","isDraft":false,"mergeStatus":"succeeded","creationDate":"2026-11-25T08:10:00Z","sourceRefName":"refs/heads/task/usage-ring","createdBy":{"displayName":"Sam Reed"},"reviewers":[{"vote":10}]}
]}"#
    .to_string()
}

/// The organizations of an account (GitHub, Gitea).
pub fn orgs() -> String {
    r#"[{"login":"acme","username":"acme"}]"#.to_string()
}

/// GitLab's groups an account may make projects in.
pub fn groups() -> String {
    r#"[{"id":7,"full_path":"acme"}]"#.to_string()
}

/// Azure DevOps' projects.
pub fn projects() -> String {
    r#"{"count":1,"value":[{"id":"p1","name":"web"}]}"#.to_string()
}
