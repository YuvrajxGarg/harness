import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type EngineInfo, type Settings } from "../api";

const FIELDS: { key: keyof Settings; label: string; hint: string; dir?: boolean }[] = [
  { key: "default_cwd", label: "Default project folder", hint: "Where new sessions start", dir: true },
  { key: "brain_dir", label: "Brain folder", hint: "Local clone of your second-brain repo, for search", dir: true },
  { key: "brain_mcp_server", label: "Brain MCP server name", hint: "As Claude Code names it. Default claude_ai_Second_Brain" },
  { key: "claude_path", label: "claude binary", hint: "Leave empty to auto-detect" },
  { key: "codex_path", label: "codex binary", hint: "Leave empty to auto-detect" },
  { key: "default_model", label: "Default model", hint: "e.g. opus, sonnet. Empty = CLI default" },
  { key: "default_permission_mode", label: "Default permission mode", hint: "auto, default, acceptEdits, plan, bypassPermissions" },
];

export function SettingsView({ info, onSaved }: { info: EngineInfo | null; onSaved: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api.settings().then(setS);
  }, []);

  if (!s) return null;

  const save = async () => {
    await api.saveSettings(s);
    setMsg("Saved");
    onSaved();
    setTimeout(() => setMsg(""), 1500);
  };

  return (
    <div className="pad" style={{ maxWidth: 1000 }}>
      <div className="card">
        <div className="card-h"><h3>Wiring</h3><span className="sub">folders, binaries and defaults</span></div>
        <div className="card-b form">
          {FIELDS.map((f) => (
            <Row key={f.key} label={f.label} hint={f.hint}>
              <div style={{ display: "flex", gap: 8 }}>
                <input className="input" value={s[f.key]} onChange={(e) => setS({ ...s, [f.key]: e.target.value })} />
                {f.dir && (
                  <button className="btn" onClick={async () => { const d = await open({ directory: true }); if (typeof d === "string") setS({ ...s, [f.key]: d }); }}>
                    Pick
                  </button>
                )}
              </div>
            </Row>
          ))}
          <div />
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button className="btn primary" onClick={save}>Save</button>
            <span className="green">{msg}</span>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-h"><h3>Engines</h3></div>
        <div className="card-b form">
          <Row label="Claude Code" hint={info?.claude.path ?? "not found: install with curl -fsSL https://claude.ai/install.sh | bash"}>
            <span className={`pill ${info?.claude.version ? "green" : "red"}`}><span className="d" />{info?.claude.version ?? "Not installed"}</span>
          </Row>
          <Row label="Codex CLI" hint={info?.codex.path ?? "optional"}>
            <span className={`pill ${info?.codex.version ? "green" : ""}`}><span className="d" />{info?.codex.version ?? "Not installed"}</span>
          </Row>
          <Row label="Collector" hint="Hooks and OpenTelemetry are posted here">
            <span className="mono">http://127.0.0.1:{info?.collectorPort}</span>
          </Row>
        </div>
      </div>

      <div className="card">
        <div className="card-h"><h3>Track terminal sessions too</h3></div>
        <div className="card-b">
          <div className="sub" style={{ marginBottom: 10 }}>Add to your shell profile and every interactive claude you run sends telemetry to VZN while it's open.</div>
          <div className="code sel">{`export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/json
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:${info?.collectorPort ?? 47821}`}</div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <>
      <div>
        <div className="h">{label}</div>
        <div className="d">{hint}</div>
      </div>
      <div>{children}</div>
    </>
  );
}
