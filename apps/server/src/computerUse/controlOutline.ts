import type { ControlNode, ControlView } from "./macControls.ts";

const MAX_LINES = 220;
const MAX_NAME = 120;

const KINDS: Readonly<Record<string, string>> = {
  AXStaticText: "text",
  AXTextArea: "text field",
  AXPopUpButton: "popup",
  AXMenuBarItem: "menu",
  AXWebArea: "page",
};
/** The title bar's buttons have no name, and one of them closes the window. */
const WINDOW_BUTTONS: Readonly<Record<string, string>> = {
  AXCloseButton: "close window button",
  AXMinimizeButton: "minimize window button",
  AXZoomButton: "zoom window button",
  AXFullScreenButton: "full screen button",
};
/** Shown after a control only when it can do more than its kind suggests. */
const UNREMARKABLE = new Set(["press", "scroll_to"]);
const TOGGLES = new Set(["AXCheckBox", "AXRadioButton"]);

const quote = (text: string) =>
  JSON.stringify(text.length > MAX_NAME ? `${text.slice(0, MAX_NAME)}…` : text);

function kind(node: ControlNode) {
  if (node.protected) return "password field";
  const windowButton = WINDOW_BUTTONS[node.subrole ?? ""];
  if (windowButton !== undefined) return windowButton;
  if (node.subrole === "AXSwitch") return "switch";
  if (node.subrole === "AXSearchField") return "search field";
  return (
    KINDS[node.role] ??
    (node.role
      .replace(/^AX/, "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase() ||
      "control")
  );
}

/** Most containers can scroll into view and have a right-click menu; that alone is not worth a line. */
const isUseful = (node: ControlNode) =>
  node.actions?.some((action) => action !== "scroll_to" && action !== "menu") ?? false;

/** Unnamed buttons and rows read as the text inside them. */
function label(nodes: ReadonlyArray<ControlNode>, index: number) {
  const node = nodes[index]!;
  if (node.name) return node.name;
  if (node.role === "AXStaticText") return node.value ?? "";
  if (!isUseful(node)) return "";
  const inside: Array<string> = [];
  const within = new Set([index]);
  for (let at = index + 1; at < nodes.length && within.has(nodes[at]!.parent); at++) {
    within.add(at);
    const child = nodes[at]!;
    const text = child.role === "AXStaticText" ? child.value || child.name : child.name;
    if (text && !inside.includes(text)) inside.push(text);
    if (inside.length === 4) break;
  }
  return inside.join(", ");
}

function line(node: ControlNode, index: number, name: string) {
  const actions = node.actions ?? [];
  const parts = [`[${index}] ${kind(node)}${name ? ` ${quote(name)}` : ""}`];
  if (TOGGLES.has(node.role)) {
    parts.push(node.value === "1" ? "on" : node.value === "0" ? "off" : "mixed");
  } else if (node.value && node.value !== name) {
    parts.push(`= ${quote(node.value)}`);
  }
  if (node.disabled) parts.push("disabled");
  if (node.focused) parts.push("focused");
  if (node.selected) parts.push("selected");
  const special = actions.filter((action) => !UNREMARKABLE.has(action));
  if (special.length > 0) parts.push(`(${special.join(", ")})`);
  return parts.join(" ");
}

/** Lists what an agent can read or act on, one control per line, indented by what contains it. */
export function controlOutline(view: ControlView, query?: string) {
  const { nodes } = view;
  const names = nodes.map((_, index) => label(nodes, index));
  const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const path = (index: number) => {
    const above: Array<string> = [];
    for (let at = nodes[index]!.parent; at >= 0; at = nodes[at]!.parent) {
      const name = names[at];
      if (name && above[0] !== name) above.unshift(name);
    }
    return above.slice(-3).join(" > ");
  };

  const depth: Array<number> = [];
  const lines: Array<string> = [];
  let found = 0;
  nodes.forEach((node, index) => {
    const name = names[index]!;
    const above = node.parent < 0 ? -1 : depth[node.parent]!;
    const repeats =
      node.role === "AXStaticText" && node.parent >= 0 && names[node.parent]!.includes(name);
    const shown = node.protected || isUseful(node) || (name !== "" && !repeats);
    depth.push(shown ? above + 1 : above);
    if (!shown) return;
    const row = line(node, index, name);
    if (words.length > 0) {
      const from = path(index);
      const text = `${row} ${from}`.toLowerCase();
      if (!words.every((word) => text.includes(word))) return;
      found++;
      if (lines.length < MAX_LINES) lines.push(from ? `${row} in ${quote(from)}` : row);
      return;
    }
    found++;
    if (lines.length < MAX_LINES) lines.push(`${"  ".repeat(above + 1)}${row}`);
  });

  const head = [
    `View ${view.view}: ${view.app}${view.front ? " (in front)" : " (in the background)"}${view.window ? `, window ${quote(view.window)}` : ""}.`,
  ];
  if (view.otherWindows.length > 0) {
    head.push(`Other windows: ${view.otherWindows.map(quote).join(", ")}.`);
  }
  if (found === 0) {
    head.push(
      words.length > 0
        ? `Nothing here matches ${quote(query!)}.`
        : "This app exposes no controls here; use the computer tool.",
    );
  }
  if (found > lines.length) head.push(`${found - lines.length} more not shown: pass a query.`);
  if (view.cut) head.push("The app has more than could be read.");
  return [head.join(" "), ...lines].join("\n");
}
