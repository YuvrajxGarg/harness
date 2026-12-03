import {
  appendMemoryLine,
  editMemoryLine,
  ClaudeAgentsError,
  ClaudeProjectPreferences,
  type ClaudeAgentDefinition,
  type ClaudeAgentFile,
  type ClaudeCustomFace,
  type ClaudeFaceStyle,
  type ClaudeAgentsListResult,
  type ClaudeAgentsRemoveInput,
  type ClaudeAgentsSaveInput,
  type ClaudeProjectMemoryUpdateInput,
  type ClaudeProjectNotesSetInput,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { LEAD_CARD_LIMITS } from "@t3tools/shared/leadCards";
import { LEAD_CARD_FENCE, LEAD_STATUS_FENCE } from "@t3tools/shared/leadReader";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import { resolveClaudeHomePath } from "../provider/Drivers/ClaudeHome.ts";
import { ensureVznModsGuide, vznModsInstructions } from "../vznMods/VznModFiles.ts";
import { vznArtifactsInstructions } from "../vznArtifacts/VznArtifactFiles.ts";
import { isSpaceOrchestrator } from "../orchestration-v2/spaceUpdates.ts";
import { isDefaultVznHome, vznHomeDirectory } from "../vznHome.ts";

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
// Written in this order so the file reads like Claude Code's own `/agents` output.
const KNOWN_KEYS = [
  "name",
  "description",
  "model",
  "color",
  "tools",
  "permissionMode",
  "role",
  "face",
  "faceStyle",
  "shape",
  "accessory",
  "portrait",
  "lead",
  "sidekicks",
] as const;

const fail = (message: string) => new ClaudeAgentsError({ message });

function splitFile(contents: string): { frontmatter: Record<string, unknown>; body: string } {
  const match = FRONTMATTER.exec(contents);
  if (!match) return { frontmatter: {}, body: contents };
  let parsed: unknown;
  try {
    parsed = parseYaml(match[1] ?? "");
  } catch {
    parsed = null;
  }
  const frontmatter =
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  return { frontmatter, body: contents.slice(match[0].length) };
}

const text = (value: unknown) =>
  typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : undefined;

/** A portrait is written as a YAML map so it reads well in the file; VZN passes it as JSON. */
function portraitText(value: unknown): string | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const json = JSON.stringify(value);
  return json.length <= 16_000 ? json : undefined;
}

function portraitValue(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** A sidekick roster is written as a YAML list; VZN passes it as JSON. */
function sidekicksText(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const json = JSON.stringify(value.filter((entry) => entry !== null && typeof entry === "object"));
  return json.length <= 64_000 ? json : undefined;
}

/** Reads one agent file; files without a valid `name` are not agents Claude Code can run. */
export function parseClaudeAgentFile(
  contents: string,
  filePath: string,
  fallbackName: string,
): ClaudeAgentFile | null {
  const { frontmatter, body } = splitFile(contents);
  const name = text(frontmatter.name)?.trim() ?? fallbackName;
  if (!NAME.test(name)) return null;
  const optional = (key: string) => {
    const value = text(frontmatter[key])?.trim();
    return value ? value : undefined;
  };
  const model = optional("model");
  const color = optional("color");
  const tools = optional("tools");
  const permissionMode = optional("permissionMode");
  const role = optional("role");
  const face = optional("face");
  const faceStyle = optional("faceStyle");
  const shape = optional("shape");
  const accessory = optional("accessory");
  const portrait = portraitText(frontmatter.portrait);
  const sidekicks = sidekicksText(frontmatter.sidekicks);
  return {
    name,
    description: text(frontmatter.description)?.trim() ?? "",
    prompt: body.replace(/^\r?\n/, "").trimEnd(),
    ...(model ? { model } : {}),
    ...(color ? { color } : {}),
    ...(tools ? { tools } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(role ? { role } : {}),
    ...(face ? { face } : {}),
    ...(faceStyle ? { faceStyle } : {}),
    ...(shape ? { shape } : {}),
    ...(accessory ? { accessory } : {}),
    ...(portrait ? { portrait } : {}),
    ...(frontmatter.lead === true ? { lead: true } : {}),
    ...(sidekicks ? { sidekicks } : {}),
    filePath,
  };
}

/** Writes the agent over `existing`, keeping any frontmatter keys VZN does not manage. */
export function renderClaudeAgentFile(agent: ClaudeAgentDefinition, existing: string | null) {
  const kept = existing === null ? {} : splitFile(existing).frontmatter;
  const frontmatter: Record<string, unknown> = {};
  for (const key of KNOWN_KEYS) {
    const value = agent[key];
    if (value === undefined || value === "" || value === false) continue;
    if (key === "portrait" || key === "sidekicks") {
      const parsed = portraitValue(value as string);
      if (key === "portrait" ? parsed !== undefined : Array.isArray(parsed)) {
        frontmatter[key] = parsed;
      }
      continue;
    }
    frontmatter[key] = value;
  }
  for (const [key, value] of Object.entries(kept)) {
    if (!(KNOWN_KEYS as ReadonlyArray<string>).includes(key)) frontmatter[key] = value;
  }
  const yaml = stringifyYaml(frontmatter, { lineWidth: 0 }).trimEnd();
  return `---\n${yaml}\n---\n\n${agent.prompt.trim()}\n`;
}

const agentsDirectory = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* resolveClaudeHomePath({ homePath: "" }, process.env);
  return path.join(home, "agents");
});

/**
 * A dev or test build keeps its own VZN home, but Claude Code reads one agents folder per user, so
 * saving a crew agent there changes the installed app's crew too.
 */
export const sharesAgentsWithInstalledApp = Effect.fn(
  "ClaudeAgentFiles.sharesAgentsWithInstalledApp",
)(function* (directory: string) {
  if (yield* isDefaultVznHome) return false;
  const path = yield* Path.Path;
  const userAgents = path.join(yield* HostProcess.HomeDirectory, ".claude", "agents");
  return path.resolve(directory) === path.resolve(userAgents);
});

const readOptional = (fileSystem: FileSystem.FileSystem, filePath: string) =>
  fileSystem.readFileString(filePath).pipe(Effect.orElseSucceed(() => null));

const FACE_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** Reads one custom face file; anything unreadable is skipped rather than failing the list. */
export function parseCustomFace(id: string, contents: string): ClaudeCustomFace | null {
  if (!FACE_ID.test(id)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const { name, portrait } = parsed as Record<string, unknown>;
  const text = portraitText(portrait);
  if (typeof name !== "string" || !name.trim() || !text) return null;
  return { id, name: name.trim().slice(0, 60), portrait: text };
}

const STYLE_ROW = /^[fen.]{24}$/;

/** Reads one face style file. A style must cover the eyes and mouth, where every face draws. */
export function parseFaceStyle(id: string, contents: string): ClaudeFaceStyle | null {
  if (!FACE_ID.test(id)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const { name, rows } = parsed as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim() || !Array.isArray(rows) || rows.length !== 24) {
    return null;
  }
  if (!rows.every((row): row is string => typeof row === "string" && STYLE_ROW.test(row))) {
    return null;
  }
  const face = (x: number, y: number) => rows[y]![x] === "f";
  const featuresFit =
    [6, 8, 15, 17].every((x) => face(x, 11) && face(x, 12)) && face(9, 17) && face(14, 17);
  return featuresFit ? { id, name: name.trim().slice(0, 60), rows } : null;
}

// Outside ~/.claude, which Claude Code treats as protected, so a chat can save a face without
// asking for approval.
const listVznFiles = Effect.fnUntraced(function* <T>(
  folder: string,
  parse: (id: string, contents: string) => T | null,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.join(yield* vznHomeDirectory, folder);
  const entries = yield* fileSystem
    .readDirectory(directory)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const items: T[] = [];
  for (const entry of entries.toSorted()) {
    if (!entry.endsWith(".json")) continue;
    const contents = yield* readOptional(fileSystem, path.join(directory, entry));
    const item = contents === null ? null : parse(entry.slice(0, -5), contents);
    if (item) items.push(item);
  }
  return { directory, items };
});

const readAgentFiles = Effect.fnUntraced(function* (directory: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fileSystem
    .readDirectory(directory)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const agents: ClaudeAgentFile[] = [];
  for (const entry of entries.toSorted()) {
    if (!entry.endsWith(".md")) continue;
    const filePath = path.join(directory, entry);
    const contents = yield* readOptional(fileSystem, filePath);
    if (contents === null) continue;
    const agent = parseClaudeAgentFile(contents, filePath, entry.slice(0, -3));
    if (agent) agents.push(agent);
  }
  return agents;
});

/** The crew agent a thread with this title runs as, if any. */
export const claudeAgentForTitle = Effect.fn("ClaudeAgentFiles.agentForTitle")(function* (
  title: string,
) {
  return claudeAgentOfThread(yield* readAgentFiles(yield* agentsDirectory), { title });
});

export const listClaudeAgents = Effect.fn("ClaudeAgentFiles.list")(function* () {
  const directory = yield* agentsDirectory;
  const agents = yield* readAgentFiles(directory);
  const faces = yield* listVznFiles("faces", parseCustomFace);
  const styles = yield* listVznFiles("styles", parseFaceStyle);
  return {
    directory,
    sharedWithInstalledApp: yield* sharesAgentsWithInstalledApp(directory),
    agents,
    faces: faces.items,
    facesDirectory: faces.directory,
    styles: styles.items,
    stylesDirectory: styles.directory,
  } satisfies ClaudeAgentsListResult;
});

export const saveClaudeAgent = Effect.fn("ClaudeAgentFiles.save")(function* (
  input: ClaudeAgentsSaveInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* agentsDirectory;
  const { agent } = input;
  if (!NAME.test(agent.name)) return yield* fail("Agent names use lowercase letters and hyphens.");
  if (agent.description.trim().length === 0) {
    return yield* fail("Claude Code needs a description to know when to use the agent.");
  }
  const filePath = path.join(directory, `${agent.name}.md`);
  if (input.onlyNewSidekicks === true) {
    const current = yield* readOptional(fileSystem, filePath);
    const parsed = current === null ? null : parseClaudeAgentFile(current, filePath, agent.name);
    if (current === null || parsed === null) {
      return yield* fail(`There is no agent named ${agent.name}.`);
    }
    if (parsed.sidekicks !== undefined || agent.sidekicks === undefined) return { agent: parsed };
    const { filePath: _filePath, ...definition } = parsed;
    const contents = renderClaudeAgentFile({ ...definition, sidekicks: agent.sidekicks }, current);
    yield* fileSystem
      .writeFileString(filePath, contents)
      .pipe(Effect.mapError(() => fail(`Couldn't write ${filePath}.`)));
    return { agent: parseClaudeAgentFile(contents, filePath, agent.name)! };
  }
  if (input.expectedPrompt !== undefined) {
    const current = yield* readOptional(fileSystem, filePath);
    const parsed = current === null ? null : parseClaudeAgentFile(current, filePath, agent.name);
    if (parsed === null) return yield* fail(`There is no agent named ${agent.name}.`);
    if (parsed.prompt.trim() !== input.expectedPrompt.trim()) return { agent: parsed };
  }
  const previousPath =
    input.previousName && input.previousName !== agent.name
      ? path.join(directory, `${input.previousName}.md`)
      : null;
  if (previousPath !== null && (yield* readOptional(fileSystem, filePath)) !== null) {
    return yield* fail(`An agent named ${agent.name} already exists.`);
  }
  const existing = yield* readOptional(fileSystem, previousPath ?? filePath);
  const contents = renderClaudeAgentFile(agent, existing);
  yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(
    Effect.andThen(fileSystem.writeFileString(filePath, contents)),
    Effect.mapError(() => fail(`Couldn't write ${filePath}.`)),
  );
  if (previousPath !== null) {
    yield* fileSystem.remove(previousPath).pipe(Effect.ignore);
  }
  return { agent: parseClaudeAgentFile(contents, filePath, agent.name)! };
});

export const removeClaudeAgent = Effect.fn("ClaudeAgentFiles.remove")(function* (
  input: ClaudeAgentsRemoveInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* agentsDirectory;
  if (!NAME.test(input.name)) return { removed: false };
  const removed = yield* fileSystem.remove(path.join(directory, `${input.name}.md`)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  return { removed };
});

const AGENT_TAG = "agent:";
const BRACKET_TITLE = /^\[([^\]]+)\]/;
const label = (name: string) =>
  name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

/** Goes first, so a lead or Space chat never runs crew work out of the user's sight. */
function crewHandoffRule(crew: ReadonlyArray<ClaudeAgentFile>): string {
  const names = crew.map((member) => label(member.name)).join(", ");
  const example = label(crew[0]!.name);
  return [
    `Hard rule: any work for a crew agent (${names}) MUST go through delegate_task, titled with their name in brackets like "[${example}] Security audit". Never run a crew agent as an inline or hidden sub-agent with your native Agent tool, and never do their work yourself in their name. This overrides any advice to use native subagents. VZN blocks those sub-agent calls. If delegate_task is not available, say so and stop.`,
    `After each handoff, end your reply with one fenced \`${LEAD_CARD_FENCE}\` block instead of receipt lines: {"type":"handoff","items":[{"agent":"${crew[0]!.name}","task":"<task title>","threadId":"<childThreadId>"}]}, one item per task. If a handoff failed, say that instead. Never say work is with an agent unless delegate_task returned a task for it.`,
  ].join("\n");
}

/**
 * The persona a VZN task thread runs as: the "[Name]" title a lead gives a delegated thread, or its
 * `agent:<name>` tag. Any other thread learns the crew so the user can hand work off from any chat.
 * Kept in the system prompt so the user's message stays their own words.
 */
/** The agent a thread runs as: its "[Name]" title first, then its agent tag. */
export function claudeAgentOfThread(
  agents: ReadonlyArray<ClaudeAgentFile>,
  thread: { readonly title: string; readonly tags?: ReadonlyArray<string> | undefined },
): ClaudeAgentFile | undefined {
  const tagged = thread.tags?.find((tag) => tag.startsWith(AGENT_TAG))?.slice(AGENT_TAG.length);
  const bracketed = BRACKET_TITLE.exec(thread.title)?.[1]
    ?.trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
  // The title wins: a delegated thread inherits its lead's tags but is titled for its own agent.
  return (
    agents.find((candidate) => candidate.name === bracketed) ??
    agents.find((candidate) => candidate.name === tagged)
  );
}

/** A thread that runs as the crew's lead agent, built-in or custom. */
function runsAsLead(
  agents: ReadonlyArray<ClaudeAgentFile>,
  thread: { readonly title: string; readonly tags?: ReadonlyArray<string> | undefined },
): boolean {
  return claudeAgentOfThread(agents, thread)?.lead === true;
}

// VZN shows progress and loads its own tools through these, so an agent's tool list keeps them.
const VZN_RUNTIME_TOOLS = ["ToolSearch", "TaskCreate", "TaskUpdate", "TaskList", "TodoWrite"];

/**
 * The built-in tools an agent file's `tools` line allows, plus the ones VZN runs a thread with, or
 * undefined when it allows all. MCP tools are not built-in, so their names are left to Claude.
 */
export function claudeAgentBuiltInTools(agent: Pick<ClaudeAgentFile, "tools"> | undefined) {
  const names = (agent?.tools ?? "")
    .split(",")
    .map((entry) => entry.replace(/\(.*$/, "").trim())
    .filter((name) => name !== "" && !name.startsWith("mcp__"));
  if (names.length === 0 || names.includes("*")) return undefined;
  return [...new Set([...names, ...VZN_RUNTIME_TOOLS])];
}

export function claudeAgentInstructions(
  agents: ReadonlyArray<ClaudeAgentFile>,
  thread: { readonly title: string; readonly tags?: ReadonlyArray<string> | undefined },
): string | undefined {
  const agent = claudeAgentOfThread(agents, thread);
  if (agent === undefined) {
    if (agents.length === 0) return undefined;
    const example = label(agents.find((member) => !member.lead)?.name ?? agents[0]!.name);
    return [
      crewHandoffRule(agents),
      "This app is VZN. The user keeps a crew of agents, each a Claude Code agent file:",
      agents.map((member) => `- ${label(member.name)}: ${member.description}`).join("\n"),
      `When the user asks to work on something with an agent (for example "do this with ${example}" or "@${example.toLowerCase()} find X"), hand it to them with delegate_task. Start the title with their name in brackets, like "[${example}] Research pricing pages", and that thread runs as them. If another agent is already changing files in this project, pass isolation "worktree" so they do not overwrite each other. Tell the user who you handed it to.`,
    ].join("\n\n");
  }
  const persona = [
    `In this thread you are ${label(agent.name)}, an agent in the user's VZN crew. ${agent.description}`,
    agent.prompt,
  ];
  if (!agent.lead) return persona.join("\n\n");
  const crew = agents.filter((member) => member.name !== agent.name);
  if (crew.length === 0) return persona.join("\n\n");
  const example = label(crew[0]!.name);
  return [
    crewHandoffRule(crew),
    ...persona,
    `Your crew:\n${crew.map((member) => `- ${label(member.name)}: ${member.description}`).join("\n")}`,
    `Hand work that suits a crew member to them with delegate_task. Start the title with their name in brackets, like "[${example}] Research pricing pages", and that thread runs as them. When more than one of them will change files at the same time, pass isolation "worktree" so each works in its own checkout and none overwrites another. Do small things yourself.`,
  ].join("\n\n");
}

const PROJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;
// Kept beside the agents, outside every repository, so notes never show up as a git change.
// A server with its own home (dev copy, test build) keeps them in that home instead.
const projectNotesDirectory = Effect.fnUntraced(function* (projectId: string) {
  const path = yield* Path.Path;
  if (!(yield* isDefaultVznHome)) {
    return path.join(yield* vznHomeDirectory, "project-notes", projectId);
  }
  const home = yield* resolveClaudeHomePath({ homePath: "" }, process.env);
  return path.join(home, "vzn", "projects", projectId);
});

const notesLocks = new Map<string, { readonly gate: Semaphore.Semaphore; pending: number }>();

/** One writer at a time per notes folder, so what a save checked is still what it replaces. */
const withNotesLock = <A, E, R>(directory: string, write: Effect.Effect<A, E, R>) =>
  // Found or made, and counted, in one step: a lock two savers race to make would hold neither back.
  Effect.suspend(() => {
    const entry = notesLocks.get(directory) ?? { gate: Semaphore.makeUnsafe(1), pending: 0 };
    notesLocks.set(directory, entry);
    entry.pending += 1;
    return entry.gate
      .withPermits(1)(write)
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            entry.pending -= 1;
            if (entry.pending === 0) notesLocks.delete(directory);
          }),
        ),
      );
  });

const PreferencesJson = Schema.fromJsonString(ClaudeProjectPreferences);
const decodePreferences = Schema.decodeUnknownSync(PreferencesJson);
const encodePreferences = Schema.encodeSync(PreferencesJson);
const DEFAULT_PREFERENCES = decodePreferences("{}");

function parsePreferences(contents: string | null | undefined) {
  if (contents == null) return DEFAULT_PREFERENCES;
  try {
    return decodePreferences(contents);
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export const readProjectNotes = Effect.fn("ClaudeAgentFiles.readProjectNotes")(function* (
  projectId: string,
) {
  if (!PROJECT_ID.test(projectId)) return { instructions: "", memory: "", ...DEFAULT_PREFERENCES };
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* projectNotesDirectory(projectId);
  const [instructions, memory, preferences] = yield* Effect.all([
    readOptional(fileSystem, path.join(directory, "instructions.md")),
    readOptional(fileSystem, path.join(directory, "memory.md")),
    readOptional(fileSystem, path.join(directory, "project.json")),
  ]);
  return {
    instructions: instructions ?? "",
    memory: memory ?? "",
    ...parsePreferences(preferences),
  };
});

export const writeProjectNotes = Effect.fn("ClaudeAgentFiles.writeProjectNotes")(function* (
  input: ClaudeProjectNotesSetInput,
) {
  if (!PROJECT_ID.test(input.projectId)) return yield* fail("Unknown project.");
  const path = yield* Path.Path;
  const directory = yield* projectNotesDirectory(input.projectId);
  const { projectId: _projectId, instructions, memory, keepMemory, ...preferences } = input;
  const write = (name: string, contents: string) =>
    writeFileStringAtomically({ filePath: path.join(directory, name), contents });
  return yield* withNotesLock(
    directory,
    Effect.gen(function* () {
      yield* write("instructions.md", instructions);
      if (keepMemory !== true) yield* write("memory.md", memory);
      yield* write("project.json", encodePreferences(preferences));
      return keepMemory === true
        ? yield* readProjectNotes(input.projectId)
        : { instructions, memory, ...preferences };
    }).pipe(Effect.mapError(() => fail("The project notes could not be saved."))),
  );
});

const MEMORY_CHANGED = "The project memory changed since it was opened. Nothing was saved.";

/**
 * Appends, changes or forgets one line of memory.md, or replaces it whole. An append that is already
 * there is skipped; an edit of a line or text the file no longer has is refused.
 */
export const updateProjectMemory = Effect.fn("ClaudeAgentFiles.updateProjectMemory")(function* (
  input: ClaudeProjectMemoryUpdateInput,
) {
  if (!PROJECT_ID.test(input.projectId)) return yield* fail("Unknown project.");
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* projectNotesDirectory(input.projectId);
  const file = path.join(directory, "memory.md");
  const edit = input.edit;
  const saveFailed = () => fail("The project memory could not be saved.");
  return yield* withNotesLock(
    directory,
    Effect.gen(function* () {
      // Only a missing file is empty; one that cannot be read must not be written over.
      const current = yield* fileSystem.readFileString(file).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(""),
        ),
        Effect.mapError(saveFailed),
      );
      const next =
        edit.kind === "append"
          ? appendMemoryLine(current, edit.line)
          : edit.kind === "line"
            ? editMemoryLine(current, edit)
            : edit.expected !== undefined && edit.expected !== current
              ? null
              : edit.memory;
      if (next === null) return yield* fail(MEMORY_CHANGED);
      if (next !== current) {
        yield* writeFileStringAtomically({ filePath: file, contents: next }).pipe(
          Effect.mapError(saveFailed),
        );
      }
      return yield* readProjectNotes(input.projectId);
    }),
  );
});

/** Memory rides in every thread's system prompt in the project, so only its newest lines go in. */
const MEMORY_PROMPT_MAX_CHARS = 6_000;

function memoryForPrompt(memory: string): string {
  const text = memory.trim();
  if (text === "") return "It is empty so far.";
  if (text.length <= MEMORY_PROMPT_MAX_CHARS) return `It says:\n${text}`;
  const tail = text.slice(-MEMORY_PROMPT_MAX_CHARS);
  const newest = tail.slice(tail.indexOf("\n") + 1);
  return `It is too long to include whole. Its newest lines say (read the file for the rest):\n${newest}`;
}

/**
 * How every lead replies, built-in or custom: a Space's main chat and any lead agent's thread.
 * The card syntax and limits every chat shares are in CARD_INSTRUCTIONS.
 */
export const LEAD_REPLY_INSTRUCTIONS = [
  'You lead here, so this chat holds 1-3 short sentences plus the cards above. Point to threads and reports for details: never paste a report, long lists or logs, and never a bare "PR <url>, head <sha>" line, which is for delegated children. A reply about one thread shows that thread above it, so don\'t restate it. Longer replies fold to two lines.',
  `Status on two or more threads is one \`${LEAD_STATUS_FENCE}\` block: a live card that counts as the status card, so add no update card for a thread it lists: {"summary":"…","threads":[{"threadId":"t","state":"working|waiting|parked|done","note":"…"}]}; summary and note at most ${LEAD_CARD_LIMITS.status.note} characters, ${LEAD_CARD_LIMITS.status.threads} threads; parked is finished, awaiting review. Copy each threadId from a tool result.`,
  "Merge only with pull_request_merge, never a CLI (if you have no such tool, ask the user to press Merge on GitHub), and with expectedHeadSha set to the commit the review covered: have the reviewer name it. Anything pushed after that needs a new review. A card tap, even Merge, is never approval: only the approval card that tool shows is.",
].join("\n\n");

/** The Space main chat runs for days and re-reads its whole context on every call, so it stays lean. */
export const SPACE_MAIN_CHAT_INSTRUCTIONS = [
  "This is the main chat of a VZN Space: it plans and keeps track, and its threads do the work. Hand anything longer than a quick answer or a small edit to a thread with delegate_task instead of doing it here, and read a thread's details with t3_thread_read only when you need them.",
  "Space updates arrive here as messages grouped Waiting for you, Failed, In review and Still working. The user already sees each one as a live card with links, so never repeat it. If a thread asked a question you can answer from the task or the user's instructions, answer it with t3_pending_request (action read, then respond) and its threadId. If a result changes the plan or the next step is clear, say so in one or two short sentences or start it. Anything only the user can decide stays with them: say so plainly in one line. If there is nothing to add, end your turn without any text.",
  "pull_request_merge shows the user a Merge card itself and waits for their click, so post no needs_you card for a merge. Pass method and no auto.",
].join("\n\n");

function projectNotesInstructions(notes: {
  readonly instructions: string;
  readonly memory: string;
  readonly goal: string;
  readonly autoMemory: boolean;
  readonly confirmMemory: boolean;
  readonly threadModel: string;
  readonly memoryPath: string;
}): string {
  return [
    notes.goal.trim() === "" ? null : `The goal of this project:\n${notes.goal.trim()}`,
    notes.instructions.trim() === ""
      ? null
      : `Project instructions from the user. Follow them in this project:\n${notes.instructions.trim()}`,
    [
      `Project memory lives in ${notes.memoryPath}. It holds lasting facts about this project from earlier threads.`,
      memoryForPrompt(notes.memory),
      !notes.autoMemory
        ? "The user turned off auto memory for this project: read it, but do not change that file unless they ask."
        : notes.confirmMemory
          ? "When a decision, preference or lasting fact comes up that a later thread would otherwise have to ask the user again, call memory_suggest with it as one short line. The user saves it with one click, so do not write that file yourself unless they ask. Suggest only real decisions, at most a few per turn, nothing already in memory, and never secrets."
          : "When you learn something a later thread would otherwise have to ask the user again, such as a decision, a preference or where something lives, append it to that file as one short line. Keep it under 4 KB, and do not save secrets.",
    ].join("\n"),
    notes.threadModel.trim() === ""
      ? null
      : `Threads you start with delegate_task in this project run on ${notes.threadModel.trim()}: pass target {"model": "${notes.threadModel.trim()}"} unless the user names another model.`,
  ]
    .filter((part): part is string => part !== null)
    .join("\n\n");
}

/** One named part of what VZN adds to a thread's system prompt, so a change to it can be told apart. */
export interface VznInstructionSection {
  readonly key: string;
  readonly text: string;
}

/** The names a hidden update note gives each section, by key. */
export const VZN_INSTRUCTION_SECTION_TITLES: Readonly<Record<string, string>> = {
  runtime: "How VZN runs this thread",
  tasks: "Task checklist",
  orchestration: "Delegation, background work and messages to the user",
  computer: "Computer use",
  crew: "Your role and crew",
  space: "Space main chat",
  lead: "Lead replies and cards",
  project: "Project notes and memory",
  mods: "Mods",
  artifacts: "Artifacts",
};

/** Everything VZN appends to a Claude thread's system prompt for this thread, in order. */
export function threadInstructionSections(input: {
  readonly agents: ReadonlyArray<ClaudeAgentFile>;
  readonly thread: Parameters<typeof claudeAgentInstructions>[1] & {
    readonly projectId?: string | undefined;
  };
  readonly spaceMainChat?: boolean;
  readonly notes: Parameters<typeof projectNotesInstructions>[0] | null;
  readonly modsGuidePath: string;
}): ReadonlyArray<VznInstructionSection> {
  // Every Space main chat leads, whatever agent (or none) it runs as.
  const lead = input.spaceMainChat === true || runsAsLead(input.agents, input.thread);
  const sections: ReadonlyArray<readonly [string, string | null | undefined]> = [
    ["crew", claudeAgentInstructions(input.agents, input.thread)],
    ["space", input.spaceMainChat === true ? SPACE_MAIN_CHAT_INSTRUCTIONS : null],
    ["lead", lead ? LEAD_REPLY_INSTRUCTIONS : null],
    ["project", input.notes === null ? null : projectNotesInstructions(input.notes)],
    ["mods", vznModsInstructions(input.modsGuidePath)],
    ["artifacts", input.thread.projectId === undefined ? null : vznArtifactsInstructions()],
  ];
  return sections.flatMap(([key, text]) =>
    text === undefined || text === null || text === "" ? [] : [{ key, text }],
  );
}

/** Everything VZN appends to a Claude thread's system prompt, in order. Pure so the prompt budget can measure it. */
export function threadInstructions(input: Parameters<typeof threadInstructionSections>[0]): string {
  return threadInstructionSections(input)
    .map((section) => section.text)
    .join("\n\n");
}

/**
 * The rules VZN adds to every thread of a project, without its notes and memory, which the app
 * shows on their own. `space` and `lead` go only to a Space's main chat and lead agents.
 */
export const projectInstructionSections = Effect.fn("ClaudeAgentFiles.projectInstructionSections")(
  function* (projectId: string) {
    const { agents } = yield* listClaudeAgents();
    return threadInstructionSections({
      agents,
      thread: { title: "", projectId },
      spaceMainChat: true,
      notes: null,
      modsGuidePath: yield* ensureVznModsGuide(),
    }).map((section) => ({
      ...section,
      title: VZN_INSTRUCTION_SECTION_TITLES[section.key] ?? section.key,
      mainChatOnly: section.key === "space" || section.key === "lead",
    }));
  },
);

export const claudeInstructionSectionsForThread = Effect.fn(
  "ClaudeAgentFiles.instructionSectionsForThread",
)(function* (thread: {
  readonly title: string;
  readonly projectId?: string | undefined;
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly lineage?: { readonly parentThreadId: string | null } | undefined;
}) {
  const { agents } = yield* listClaudeAgents();
  const path = yield* Path.Path;
  const notes =
    thread.projectId === undefined || !PROJECT_ID.test(thread.projectId)
      ? null
      : {
          ...(yield* readProjectNotes(thread.projectId)),
          memoryPath: path.join(yield* projectNotesDirectory(thread.projectId), "memory.md"),
        };
  return threadInstructionSections({
    agents,
    thread,
    spaceMainChat:
      thread.lineage !== undefined && isSpaceOrchestrator({ ...thread, lineage: thread.lineage }),
    notes,
    modsGuidePath: yield* ensureVznModsGuide(),
  });
});
