"""Turns the probe's raw captures (fixtures/raw/v1/*.ndjson) into fixture candidates.

Usage: python spikes/stream-probe/tools/make-fixtures.py <raw-dir> <out-dir> [<name> ...]

Every output line is `{"t": <ms since the launch>, "dir": "in" | "out", "line": <frame>}`,
one file per probe script. This pass only removes what must never leave the machine or makes
fixtures large; `crates/scrub-fixtures` then replaces user names, paths, e-mail addresses,
UUIDs and hex. Nothing is added or reordered.

Removed or replaced: the account's e-mail and organization, the process id, the messaging
pipe, MCP connector names, URLs and ids, the plan's name, usage and overage state, the
login expiry, synced-skill paths, base64
attachments, thinking signatures, and streamed deltas beyond the first few of a block. Long
command lists are cut to their first three entries except where the script asks for the full
list (`FULL_COMMANDS`).
"""

import json
import re
import sys
from pathlib import Path

# The run whose command list is kept whole (the real `/` list).
FULL_COMMANDS = {"a1-control"}
MAX_DELTAS = 4

SIGNATURE = re.compile(r"^[A-Za-z0-9+/=]{80,}$")
MSG = re.compile(r"\b(msg|toolu|srvtoolu|rs)_[A-Za-z0-9]{10,}")
# Names of the account's connectors and their tools: which services the account uses.
# `mcp__<server>__<tool>`, `claude_ai_<Name>` server keys, `claude.ai <Name>` labels.
MCP_TOOL = re.compile(r"^mcp__(?!connector_)(.+?)__(.+)$")
MCP_SERVER = re.compile(r"^claude_ai_(?!Connector)([A-Za-z0-9_-]+)$")
# Skills synced from the account (`anthropic-skills:<name>` may be its own).
SYNCED = re.compile(r"anthropic-skills:[A-Za-z0-9_-]+")
CLAUDE_AI = re.compile(r"claude\.ai (?!Connector)[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)*")


def strip_base64(value):
    if isinstance(value, str) and len(value) > 200 and not re.search(r"\s", value):
        if re.fullmatch(r"[A-Za-z0-9+/=]+", value):
            return f"<{len(value)} base64 characters>"
    if isinstance(value, dict):
        return {k: strip_base64(v) for k, v in value.items()}
    if isinstance(value, list):
        return [strip_base64(v) for v in value]
    return value


def scrub_frame(line, keep_commands, ids, seen=None):
    """One frame, in place; `ids` maps message and tool ids to stable short ones. `seen`
    marks that a `system/init` came before (later inits keep the first 3 entries of their
    long lists)."""
    if not isinstance(line, dict):
        return line
    if seen is not None and line.get("type") == "system" and line.get("subtype") == "init":
        if seen.get("init"):
            for key in ("tools", "slash_commands", "terminal_slash_commands", "skills", "agents", "mcp_servers", "plugins"):
                if isinstance(line.get(key), list):
                    line[key] = line[key][:3]
        seen["init"] = True
    if line.get("type") == "control_response":
        body = (line.get("response") or {}).get("response")
        if isinstance(body, dict):
            if "account" in body:
                acct = body["account"] or {}
                body["account"] = {
                    k: acct[k] for k in ("subscriptionType", "apiProvider", "apiKeySource") if k in acct
                }
                # The plan is the account's; only its form matters (a display name).
                if "subscriptionType" in body["account"]:
                    body["account"]["subscriptionType"] = "Claude <Plan>"
            body.pop("pid", None)
            # Suggestions from the account's synced skills name its organization and account.
            if isinstance(body.get("suggestions"), list):
                body["suggestions"] = [x for x in body["suggestions"] if ":" not in x.get("path", "")] + [
                    {"path": "C:\<profile>\claude\skills\synced\<ids>\pptx\SKILL.md"}
                    for x in body["suggestions"][:40] if x.get("path", "").endswith("pptx\SKILL.md")
                ]
            if not keep_commands and isinstance(body.get("commands"), list):
                body["commands"] = body["commands"][:3]
            if "mcpServers" in body:
                body["mcpServers"] = [scrub_server(n, s) for n, s in enumerate(body["mcpServers"])]
            if "mcpTools" in body:
                body["mcpTools"] = body["mcpTools"][:3]
            if "gridRows" in body:
                body["gridRows"] = body["gridRows"][:2]
                for key in ("skills", "slashCommands"):
                    sec = body.get(key)
                    if isinstance(sec, dict) and isinstance(sec.get("skillFrontmatter"), list):
                        sec["skillFrontmatter"] = sec["skillFrontmatter"][:3]
            if "sources" in body and "effective" in body:
                eff = body.get("effective") or {}
                eff.pop("theme", None)
                for s in body.get("sources", []):
                    if isinstance(s.get("settings"), dict):
                        s["settings"].pop("theme", None)
    if line.get("type") == "system":
        sub = line.get("subtype")
        if sub == "commands_changed" and isinstance(line.get("commands"), list):
            line["commands"] = line["commands"][:3]
        if sub == "init":
            line.pop("messaging_socket_path", None)
    if line.get("type") == "rate_limit_event":
        info = line.get("rate_limit_info") or {}
        for win in (info.get("unifiedWindows") or {}).values():
            if "utilization" in win:
                win["utilization"] = 0.1
            if "resetsAt" in win:
                win["resetsAt"] = 1800000000
        if "resetsAt" in info:
            info["resetsAt"] = 1800000000
        for key in ("overageStatus", "overageDisabledReason"):
            if key in info:
                info[key] = f"<{key}>"
    if "credential_expires_at" in line:
        line["credential_expires_at"] = "2030-01-01T00:00:00.000Z"
    return strip_ids(line, ids)


def scrub_server(n, s):
    s = dict(s)
    if s.get("scope") == "claudeai" or s.get("source") == "claudeai":
        s["name"] = f"claude.ai Connector {n + 1}"
        cfg = dict(s.get("config") or {})
        if "url" in cfg:
            cfg["url"] = "https://example.invalid/mcp"
        if "id" in cfg:
            cfg["id"] = f"mcpsrv_{n + 1}"
        s["config"] = cfg
    return s


def anonymize(value, names):
    """Replaces connector and MCP tool names (which services the account uses) everywhere."""
    if isinstance(value, str):
        m = MCP_TOOL.match(value)
        if m:
            server = names.setdefault(("server", m.group(1)), f"connector_{len(names) + 1}")
            tool = names.setdefault(("tool", value), f"tool_{len(names) + 1}")
            return f"mcp__{server}__{tool}"
        m = MCP_SERVER.match(value)
        if m:
            return names.setdefault(("server", value[len("claude_ai_"):]), f"connector_{len(names) + 1}")
        value = SYNCED.sub(
            lambda m: names.setdefault(("skill", m.group(0)), f"anthropic-skills:skill-{len(names) + 1}"), value
        )
        return CLAUDE_AI.sub(
            lambda m: "claude.ai " + names.setdefault(("label", m.group(0)), f"Connector {len(names) + 1}"), value
        )
    if isinstance(value, dict):
        return {anonymize(k, names) if isinstance(k, str) and k.startswith("mcp__") else k: anonymize(v, names) for k, v in value.items()}
    if isinstance(value, list):
        return [anonymize(v, names) for v in value]
    return value


def strip_ids(value, ids):
    """Short message and tool ids, thinking signatures and base64."""
    if isinstance(value, str):
        if SIGNATURE.match(value) and len(value) > 120:
            return "<signature>"

        def repl(m):
            full = m.group(0)
            if full not in ids:
                ids[full] = f"{m.group(1)}_{len(ids) + 1:04d}"
            return ids[full]

        return MSG.sub(repl, value)
    if isinstance(value, dict):
        return {k: strip_ids(v, ids) for k, v in value.items()}
    if isinstance(value, list):
        return [strip_ids(v, ids) for v in value]
    return value


def trim_deltas(frames):
    """Keeps the first MAX_DELTAS deltas of each content block of each message."""
    out, counts, dropped = [], {}, 0
    for f in frames:
        line = f["line"]
        if isinstance(line, dict) and line.get("type") == "stream_event":
            ev = line.get("event") or {}
            if ev.get("type") == "content_block_start":
                counts[(line.get("parent_tool_use_id"), ev.get("index"))] = 0
            if ev.get("type") == "content_block_delta":
                key = (line.get("parent_tool_use_id"), ev.get("index"))
                counts[key] = counts.get(key, 0) + 1
                if counts[key] > MAX_DELTAS and (ev.get("delta") or {}).get("type") != "signature_delta":
                    dropped += 1
                    continue
        out.append(f)
    return out, dropped


def main():
    raw, out = Path(sys.argv[1]), Path(sys.argv[2])
    names = sys.argv[3:] or sorted(p.stem for p in raw.glob("*.ndjson"))
    out.mkdir(parents=True, exist_ok=True)
    for name in names:
        src = raw / f"{name}.ndjson"
        if not src.is_file():
            print("missing", src)
            continue
        frames, ids, names, seen, t0 = [], {}, {}, {}, None
        keep = name in FULL_COMMANDS
        for text in src.read_text(encoding="utf-8").splitlines():
            rec = json.loads(text)
            t0 = t0 if t0 is not None else rec["ts"]
            if rec["dir"] not in ("in", "out"):
                continue
            line = anonymize(scrub_frame(strip_base64(rec["line"]), keep, ids, seen), names)
            frames.append({"t": rec["ts"] - t0, "dir": rec["dir"], "line": line})
        frames, dropped = trim_deltas(frames)
        dest = out / f"{name}.ndjson"
        with dest.open("w", encoding="utf-8", newline="\n") as f:
            for rec in frames:
                f.write(json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"{name}: {len(frames)} frames ({dropped} deltas left out), {dest.stat().st_size} bytes")


if __name__ == "__main__":
    main()
