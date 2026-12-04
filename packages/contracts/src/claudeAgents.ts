import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * A Claude Code subagent: one Markdown file in `~/.claude/agents/<name>.md`. Claude Code
 * reads `name`, `description`, `model`, `effort`, `color`, `tools` and `permissionMode`; it ignores
 * the keys VZN adds (`role`, `face`, `faceStyle`, `shape`, `accessory`, `portrait`, `lead`,
 * `sidekicks`).
 */
export const ClaudeAgentName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/),
).annotate({ description: "Lowercase letters, digits and hyphens; also the file name." });
export type ClaudeAgentName = typeof ClaudeAgentName.Type;

export const ClaudeAgentDefinition = Schema.Struct({
  name: ClaudeAgentName,
  /** When Claude should use this agent. Claude Code needs it to pick the agent. */
  description: Schema.String.check(Schema.isMaxLength(2_000)),
  /** The agent's system prompt: the file's body. */
  prompt: Schema.String.check(Schema.isMaxLength(100_000)),
  model: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
  /** Reasoning effort, such as `high`; a delegated thread runs at it when its model offers it. */
  effort: Schema.optional(Schema.String.check(Schema.isMaxLength(20))),
  color: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  tools: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  permissionMode: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  role: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  face: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  /** The head shape a character face is drawn on: `boxed`, `rounded`, or a custom style's id. */
  faceStyle: Schema.optional(Schema.String.check(Schema.isMaxLength(48))),
  shape: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  accessory: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  /** A custom pixel portrait as JSON (a `PortraitSpec`); the file stores it as a YAML map. */
  portrait: Schema.optional(Schema.String.check(Schema.isMaxLength(16_000))),
  lead: Schema.optional(Schema.Boolean),
  /**
   * The agent's sidekick roster as JSON: an array of `{ name, role?, face?, source? }`, the names
   * its unnamed subagents take in turn. The file stores it as a YAML list.
   */
  sidekicks: Schema.optional(Schema.String.check(Schema.isMaxLength(64_000))),
});
export type ClaudeAgentDefinition = typeof ClaudeAgentDefinition.Type;

export const ClaudeAgentFile = Schema.Struct({
  ...ClaudeAgentDefinition.fields,
  filePath: Schema.String,
});
export type ClaudeAgentFile = typeof ClaudeAgentFile.Type;

export const ClaudeAgentsListInput = Schema.Struct({});
export type ClaudeAgentsListInput = typeof ClaudeAgentsListInput.Type;

/** A face the user had Claude design, saved in `~/.vzn/faces/<id>.json` for any agent to wear. */
export const ClaudeCustomFace = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** A `PortraitSpec` as JSON. */
  portrait: Schema.String,
});
export type ClaudeCustomFace = typeof ClaudeCustomFace.Type;

/** A face style the user drew or had Claude design, saved in `~/.vzn/styles/<id>.json`. */
export const ClaudeFaceStyle = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** 24 rows of 24 characters: `f` face, `e` ear, `n` neck, `.` empty. */
  rows: Schema.Array(Schema.String),
});
export type ClaudeFaceStyle = typeof ClaudeFaceStyle.Type;

export const ClaudeAgentsListResult = Schema.Struct({
  directory: Schema.String,
  /** A dev or test build whose agents folder is the installed app's too. */
  sharedWithInstalledApp: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  agents: Schema.Array(ClaudeAgentFile),
  faces: Schema.Array(ClaudeCustomFace).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  facesDirectory: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  styles: Schema.Array(ClaudeFaceStyle).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  stylesDirectory: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type ClaudeAgentsListResult = typeof ClaudeAgentsListResult.Type;

export const ClaudeAgentsSaveInput = Schema.Struct({
  agent: ClaudeAgentDefinition,
  /** The agent's name before this save, when it is being renamed. */
  previousName: Schema.optional(ClaudeAgentName),
  /**
   * Writes only `agent.sidekicks` into the file as it is now, and only when it has no roster yet,
   * so a background design never overwrites edits made while it ran.
   */
  onlyNewSidekicks: Schema.optional(Schema.Boolean),
  /**
   * Writes only while the file's prompt still reads this, so an automatic update never overwrites
   * an edit the user made since the list was read.
   */
  expectedPrompt: Schema.optional(Schema.String),
});
export type ClaudeAgentsSaveInput = typeof ClaudeAgentsSaveInput.Type;

export const ClaudeAgentsSaveResult = Schema.Struct({ agent: ClaudeAgentFile });
export type ClaudeAgentsSaveResult = typeof ClaudeAgentsSaveResult.Type;

export const ClaudeAgentsRemoveInput = Schema.Struct({ name: ClaudeAgentName });
export type ClaudeAgentsRemoveInput = typeof ClaudeAgentsRemoveInput.Type;

export const ClaudeAgentsRemoveResult = Schema.Struct({ removed: Schema.Boolean });
export type ClaudeAgentsRemoveResult = typeof ClaudeAgentsRemoveResult.Type;

export class ClaudeAgentsError extends Schema.TaggedError<ClaudeAgentsError>()(
  "ClaudeAgentsError",
  { message: Schema.String },
) {}

const emptyText = Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed("")));

/** A project's settings outside its notes; an empty model means the agent's own. */
export const ClaudeProjectPreferences = Schema.Struct({
  goal: emptyText,
  autoMemory: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Agents suggest memory lines for the user to save instead of writing the file themselves. */
  confirmMemory: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  coordinatorModel: emptyText,
  threadModel: emptyText,
});

/** A project's standing instructions, memory and settings, which every agent in it reads. */
export const ClaudeProjectNotes = Schema.Struct({
  instructions: Schema.String,
  memory: Schema.String,
  ...ClaudeProjectPreferences.fields,
});
export type ClaudeProjectNotes = typeof ClaudeProjectNotes.Type;

export const ClaudeProjectNotesGetInput = Schema.Struct({
  projectId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/)),
});
export type ClaudeProjectNotesGetInput = typeof ClaudeProjectNotesGetInput.Type;

export const ClaudeProjectNotesSetInput = Schema.Struct({
  ...ClaudeProjectNotesGetInput.fields,
  ...ClaudeProjectNotes.fields,
  /** Leaves memory.md as it is on disk: a thread may have added a line since `memory` was read. */
  keepMemory: Schema.optional(Schema.Boolean),
});
export type ClaudeProjectNotesSetInput = typeof ClaudeProjectNotesSetInput.Type;

/** One memory line an agent suggested or the user typed; memory.md keeps one per line. */
export const ClaudeProjectMemoryLine = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(500),
);

/** Changes only memory.md, so a memory edit never overwrites unsaved instructions or settings. */
export const ClaudeProjectMemoryUpdateInput = Schema.Struct({
  ...ClaudeProjectNotesGetInput.fields,
  edit: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("append"), line: ClaudeProjectMemoryLine }),
    Schema.Struct({
      kind: Schema.Literal("replace"),
      memory: Schema.String,
      /** memory.md as the editor read it. The save is refused when the file says otherwise now. */
      expected: Schema.optional(Schema.String),
    }),
    // One line, found again by its text so a file that changed underneath is never overwritten.
    Schema.Struct({
      kind: Schema.Literal("line"),
      line: Schema.String,
      /** Where the line was, to tell equal lines apart. */
      index: Schema.Number,
      /** Null forgets the line. */
      text: Schema.NullOr(Schema.String),
    }),
  ]),
});
export type ClaudeProjectMemoryUpdateInput = typeof ClaudeProjectMemoryUpdateInput.Type;

export const MemorySuggestMcpInput = Schema.Struct({
  line: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300)).annotate({
    description:
      "The fact as one short line a later thread can act on, e.g. 'Payments use Stripe Checkout, not Elements'.",
  }),
  reason: Schema.optional(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description: "Why it is worth keeping, in a few words. Shown under the line.",
    }),
  ),
});
export type MemorySuggestMcpInput = typeof MemorySuggestMcpInput.Type;

export const MemorySuggestMcpResult = Schema.Struct({ shown: Schema.Boolean, note: Schema.String });
export type MemorySuggestMcpResult = typeof MemorySuggestMcpResult.Type;

const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;
const comparable = (text: string) =>
  text
    .replace(LIST_MARKER, "")
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "")
    .trim()
    .toLowerCase();

/** A memory.md line as the user reads it: without its list marker. */
export const memoryLineText = (line: string) => line.replace(LIST_MARKER, "").trim();

export const hasMemoryLine = (memory: string, line: string) => {
  const wanted = comparable(line);
  return wanted !== "" && memory.split("\n").some((existing) => comparable(existing) === wanted);
};

/** memory.md with one more `- line`; unchanged when the line is blank or already there. */
export function appendMemoryLine(memory: string, line: string): string {
  const text = line.replace(/\s*\n\s*/g, " ").trim();
  if (text === "" || hasMemoryLine(memory, text)) return memory;
  const base = memory.trimEnd();
  return `${base === "" ? "" : `${base}\n`}- ${text}\n`;
}

/** `memory` with its line `index` (or the same line elsewhere) changed or removed; null when it is gone. */
export function editMemoryLine(
  memory: string,
  edit: { readonly line: string; readonly index: number; readonly text: string | null },
): string | null {
  const lines = memory.split("\n");
  const at = lines[edit.index] === edit.line ? edit.index : lines.indexOf(edit.line);
  if (at === -1) return null;
  if (edit.text === null) return lines.filter((_, index) => index !== at).join("\n");
  const marker = LIST_MARKER.exec(edit.line)?.[0] ?? /^\s*#+\s+/.exec(edit.line)?.[0] ?? "- ";
  const text = edit.text.replace(/\s*\n\s*/g, " ").trim();
  return text === "" ? null : lines.with(at, `${marker}${text}`).join("\n");
}

/**
 * What a Claude thread started in a project reads besides the project's own notes: the rules VZN
 * adds, and the instruction files Claude Code loads from the project's folder.
 */
export const ClaudeProjectInstructionsResult = Schema.Struct({
  sections: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      title: Schema.String,
      text: Schema.String,
      /** Only a Space's main chat reads it. */
      mainChatOnly: Schema.Boolean,
    }),
  ),
  files: Schema.Array(
    Schema.Struct({
      /** Absolute, on the host. */
      path: Schema.String,
      /** From the project's folder; null for a file above it or in the Claude home. */
      relativePath: Schema.NullOr(Schema.String),
    }),
  ),
  /** A limit hit, so some files may be missing. */
  truncated: Schema.optional(Schema.Boolean),
});
export type ClaudeProjectInstructionsResult = typeof ClaudeProjectInstructionsResult.Type;
