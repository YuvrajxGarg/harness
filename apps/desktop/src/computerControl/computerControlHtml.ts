import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

const HEAD = `<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`;

/** A still glow around the screen edge: no animation, so it costs nothing while shown. */
export function computerControlGlowHtml() {
  return `<!doctype html><html><head>${HEAD}<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
body{box-sizing:border-box;border:3px solid rgba(167,139,250,.9);box-shadow:inset 0 0 28px 6px rgba(139,92,246,.55),inset 0 0 90px 10px rgba(236,72,153,.18)}
</style></head><body></body></html>`;
}

export function computerControlStopHtml(stopUrl: string) {
  const working = escape(m(msg("Claude is using your computer")));
  const takeOver = escape(m(msg("Press Esc to take over")));
  const stop = escape(
    m(msg("Stop", { $context: "button, stops the agent controlling the computer" })),
  );
  return `<!doctype html><html><head>${HEAD}<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font-family:Inter,-apple-system,"Segoe UI",system-ui,sans-serif;-webkit-user-select:none;user-select:none}
.pill{box-sizing:border-box;height:44px;display:flex;align-items:center;gap:10px;padding:0 6px 0 14px;border-radius:22px;background:rgba(18,19,25,.94);border:1px solid rgba(167,139,250,.55);color:#e7e7ea;font-size:13px}
.dot{width:8px;height:8px;border-radius:50%;background:#a78bfa;box-shadow:0 0 8px #a78bfa;flex:none}
.text{display:flex;flex-direction:column;line-height:1.2;min-width:0}
.hint{font-size:11px;color:#8b90a0}
a{margin-left:auto;flex:none;display:inline-flex;align-items:center;height:30px;padding:0 14px;border-radius:15px;background:#ef4444;color:#fff;font-weight:600;text-decoration:none;cursor:default}
a:hover{background:#dc2626}
</style></head><body><div class="pill"><span class="dot"></span><span class="text"><span>${working}</span><span class="hint">${takeOver}</span></span><a href="${escape(stopUrl)}">${stop}</a></div></body></html>`;
}

/** What the bar shows for an approval Claude is waiting on. */
export interface ComputerControlApproval {
  readonly task: string;
  readonly detail: string;
}

export interface ComputerControlBarUrls {
  /** Null when no agent is driving the computer: there is nothing to stop. */
  readonly stop: string | null;
  readonly allow: string;
  readonly deny: string;
}

export function computerControlApprovalHtml(
  approval: ComputerControlApproval,
  urls: ComputerControlBarUrls,
  sending: boolean,
  /** Varies per request with the card's place, so an agent cannot aim at Allow blind. */
  allowFirst = true,
) {
  const asking = escape(m(msg("Claude needs your OK")));
  const allow = escape(m(msg("Allow", { $context: "button, approves what the agent asks to do" })));
  const deny = escape(m(msg("Deny", { $context: "button, refuses what the agent asks to do" })));
  const stop = escape(
    m(msg("Stop", { $context: "button, stops the agent controlling the computer" })),
  );
  const detail = escape(approval.detail.slice(0, 600));
  const task = escape(approval.task.slice(0, 120));
  const buttons = sending
    ? ""
    : allowFirst
      ? `<a class="ok" href="${escape(urls.allow)}">${allow}</a><a class="no" href="${escape(urls.deny)}">${deny}</a>`
      : `<a class="no" href="${escape(urls.deny)}">${deny}</a><a class="ok" href="${escape(urls.allow)}">${allow}</a>`;
  return `<!doctype html><html><head>${HEAD}<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font-family:Inter,-apple-system,"Segoe UI",system-ui,sans-serif;-webkit-user-select:none;user-select:none}
.card{box-sizing:border-box;height:100%;display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:18px;background:rgba(18,19,25,.97);border:1px solid rgba(251,191,36,.65);box-shadow:0 8px 30px rgba(0,0,0,.45);color:#f4f4f5;font-size:14px;font-weight:600}
.top{display:flex;align-items:center;gap:8px}
.dot{width:8px;height:8px;border-radius:50%;background:#fbbf24;box-shadow:0 0 8px #fbbf24;flex:none}
.task{color:#a1a1aa;font-size:12px;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;margin-left:auto}
.detail{flex:1;font:13px ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:400;color:#e4e4e7;background:rgba(255,255,255,.06);border-radius:10px;padding:8px 10px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;word-break:break-word}
.row{display:flex;gap:8px;justify-content:flex-end}
a{display:inline-flex;align-items:center;height:32px;padding:0 18px;border-radius:16px;color:#fff;font-size:13px;font-weight:600;text-decoration:none;cursor:default}
.ok{background:#16a34a}.ok:hover{background:#15803d}
.no{background:#3f3f46}.no:hover{background:#52525b}
.stop{background:#ef4444;margin-right:auto}.stop:hover{background:#dc2626}
</style></head><body><div class="card"><div class="top"><span class="dot"></span><span>${asking}</span><span class="task">${task}</span></div><div class="detail">${detail}</div><div class="row">${urls.stop === null ? "" : `<a class="stop" href="${escape(urls.stop)}">${stop}</a>`}${buttons}</div></div></body></html>`;
}
