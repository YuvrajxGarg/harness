//! Codex CLI adapter (experimental): `codex exec --json -`, prompt on stdin.
//! Uses whatever login the Codex CLI has (ChatGPT plan or API key).
//! Event names follow `codex exec --json` JSONL; unknown events pass through as Raw.

use super::{base_command, int_of, str_of, Engine, NormEvent, RunCtx, RunRequest};
use serde_json::{json, Value};
use std::process::Command;

pub struct Codex;

impl Engine for Codex {
    fn id(&self) -> &'static str {
        "codex"
    }

    fn supports_resume(&self) -> bool {
        false
    }

    fn command(&self, binary: &str, req: &RunRequest, ctx: &RunCtx) -> Command {
        let mut c = base_command(binary);
        c.arg("exec").arg("--json").arg("--skip-git-repo-check");
        if let Some(m) = req.model.as_deref().filter(|s| !s.is_empty()) {
            c.arg("-m").arg(m);
        }
        match req.permission_mode.as_deref() {
            Some("acceptEdits") | Some("auto") => {
                c.arg("--full-auto");
            }
            Some("bypassPermissions") => {
                c.arg("--dangerously-bypass-approvals-and-sandbox");
            }
            _ => {}
        }
        c.arg("-");
        c.current_dir(&req.cwd)
            .env("HARNESS_SESSION", &ctx.harness_session_id);
        c
    }

    fn parse_line(&self, line: &str) -> Vec<NormEvent> {
        let v: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => return vec![NormEvent::Stderr { text: line.to_string() }],
        };
        let t = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
        let item = v.get("item").cloned().unwrap_or(Value::Null);
        let item_type = item.get("type").and_then(|t| t.as_str()).unwrap_or("");
        let item_id = str_of(&item, "id").unwrap_or_default();
        match (t, item_type) {
            ("thread.started", _) => vec![NormEvent::Init {
                engine_session_id: str_of(&v, "thread_id").unwrap_or_default(),
                model: None,
                cwd: None,
                tools: vec![],
            }],
            ("item.completed", "agent_message") => vec![NormEvent::Text {
                text: str_of(&item, "text").unwrap_or_default(),
            }],
            ("item.completed", "reasoning") => vec![NormEvent::Thinking {
                text: str_of(&item, "text").unwrap_or_default(),
            }],
            ("item.started", "command_execution") => vec![NormEvent::ToolUse {
                id: item_id,
                name: "Bash".into(),
                input: json!({ "command": item.get("command") }),
            }],
            ("item.completed", "command_execution") => vec![NormEvent::ToolResult {
                tool_use_id: item_id,
                content: str_of(&item, "aggregated_output").unwrap_or_default(),
                is_error: item.get("exit_code").and_then(|c| c.as_i64()).unwrap_or(0) != 0,
            }],
            ("item.completed", "file_change") => {
                let mut out = vec![];
                if let Some(changes) = item.get("changes").and_then(|c| c.as_array()) {
                    for (i, ch) in changes.iter().enumerate() {
                        let kind = str_of(ch, "kind").unwrap_or_default();
                        let id = format!("{item_id}-{i}");
                        out.push(NormEvent::ToolUse {
                            id: id.clone(),
                            name: if kind == "add" { "Write".into() } else { "Edit".into() },
                            input: json!({ "file_path": ch.get("path") }),
                        });
                        out.push(NormEvent::ToolResult { tool_use_id: id, content: kind, is_error: false });
                    }
                }
                out
            }
            ("item.completed", "mcp_tool_call") => vec![NormEvent::ToolUse {
                id: item_id,
                name: format!(
                    "mcp__{}__{}",
                    str_of(&item, "server").unwrap_or_default(),
                    str_of(&item, "tool").unwrap_or_default()
                ),
                input: item.get("arguments").cloned().unwrap_or(Value::Null),
            }],
            ("turn.completed", _) => {
                let u = v.get("usage").cloned().unwrap_or(Value::Null);
                vec![NormEvent::Result {
                    ok: true,
                    text: None,
                    cost_usd: None,
                    duration_ms: None,
                    turns: Some(1),
                    input: int_of(&u, "input_tokens"),
                    output: int_of(&u, "output_tokens"),
                    cache_read: int_of(&u, "cached_input_tokens"),
                    cache_write: 0,
                }]
            }
            ("turn.failed", _) | ("error", _) => vec![NormEvent::Result {
                ok: false,
                text: v
                    .pointer("/error/message")
                    .or_else(|| v.get("message"))
                    .and_then(|m| m.as_str())
                    .map(String::from),
                cost_usd: None,
                duration_ms: None,
                turns: None,
                input: 0,
                output: 0,
                cache_read: 0,
                cache_write: 0,
            }],
            _ => vec![NormEvent::Raw { value: v }],
        }
    }
}
