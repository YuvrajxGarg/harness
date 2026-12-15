const ALIASES: Readonly<Record<string, string>> = {
  cmd: "leftcmd",
  command: "leftcmd",
  meta: "leftsuper",
  super: "leftsuper",
  win: "leftsuper",
  windows: "leftsuper",
  ctrl: "leftcontrol",
  control: "leftcontrol",
  shift: "leftshift",
  alt: "leftalt",
  option: "leftalt",
  opt: "leftalt",
  enter: "return",
  esc: "escape",
  del: "delete",
  pgup: "pageup",
  page_up: "pageup",
  pgdn: "pagedown",
  page_down: "pagedown",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  "-": "minus",
  "=": "equal",
  ",": "comma",
  ".": "period",
  "/": "slash",
  "\\": "backslash",
  ";": "semicolon",
  "'": "quote",
  "`": "grave",
  "[": "leftbracket",
  "]": "rightbracket",
  caps_lock: "capslock",
};

/**
 * Turns "cmd+shift+t", "Return" or "ctrl+a" into key enum values, all pressed together.
 * `keyEnum` maps names to values, such as nut-js's Key.
 */
export function parseKeyCombo<K>(combo: string, keyEnum: Readonly<Record<string, K | string>>) {
  const byName = new Map<string, K>();
  for (const [name, value] of Object.entries(keyEnum)) {
    // Numeric enums map values back to names too; keep only name -> value.
    if (typeof value !== "string") byName.set(name.toLowerCase(), value);
  }
  const parts = combo
    .trim()
    .split(/\s*\+\s*(?=.)/)
    .filter((part) => part !== "");
  if (parts.length === 0) throw new Error("Give a key, such as Return or cmd+c.");
  return parts.map((part) => {
    const lower = part.toLowerCase();
    const name = ALIASES[lower] ?? (/^[0-9]$/.test(lower) ? `num${lower}` : lower);
    const key = byName.get(name);
    if (key === undefined) throw new Error(`Unknown key "${part}" in "${combo}".`);
    return key;
  });
}
