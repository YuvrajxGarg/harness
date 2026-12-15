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
  const takeOver = escape(m(msg("Move the mouse to take over")));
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
