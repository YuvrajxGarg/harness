// Node's `util.stripVTControlCharacters` patterns (chalk/ansi-regex, MIT, Sindre Sorhus).
const COMMAND = String.raw`\u001b\][\s\S]*?(?:\u0007|\u001b\\|\u009c)`;
const CONTROL = String.raw`[\u001b\u009b][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]`;
const COMMAND_OR_CONTROL_PATTERN = new RegExp(`${COMMAND}|${CONTROL}`, "g");
const CONTROL_PATTERN = new RegExp(CONTROL, "g");

/**
 * The output of Node's `util.stripVTControlCharacters`, in time that grows with the text. Node's
 * looks for the end of every unfinished command, so text full of them takes quadratic time. Here
 * commands are only looked for up to the last end there is. No sequence crosses that point.
 */
export function stripTerminalSequences(text: string): string {
  if (!/[\u001b\u009b]/.test(text)) return text;
  const lastStringEnd = text.lastIndexOf("\u001b\\");
  const end = Math.max(
    text.lastIndexOf("\u0007") + 1,
    text.lastIndexOf("\u009c") + 1,
    lastStringEnd === -1 ? 0 : lastStringEnd + 2,
  );
  return (
    text.slice(0, end).replace(COMMAND_OR_CONTROL_PATTERN, "") +
    text.slice(end).replace(CONTROL_PATTERN, "")
  );
}
