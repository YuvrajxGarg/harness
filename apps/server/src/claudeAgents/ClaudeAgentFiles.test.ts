// @effect-diagnostics nodeBuiltinImport:off - the sidekicks test points CLAUDE_CONFIG_DIR at a temp folder before the suite runs.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { VznHomeDirectory } from "../vznHome.ts";
import {
  claudeAgentBuiltInTools,
  claudeAgentForTitle,
  claudeAgentInstructions,
  parseClaudeAgentFile,
  parseCustomFace,
  parseFaceStyle,
  renderClaudeAgentFile,
  saveClaudeAgent,
  sharesAgentsWithInstalledApp,
  LEAD_REPLY_INSTRUCTIONS,
  SPACE_MAIN_CHAT_INSTRUCTIONS,
  threadInstructions,
  threadInstructionSections,
} from "./ClaudeAgentFiles.ts";

describe("Claude agent files", () => {
  it("round-trips VZN fields and keeps keys VZN does not manage", () => {
    const existing = "---\nname: scout\ndescription: old\nmcpServers: [docs]\n---\n\nOld prompt\n";
    const contents = renderClaudeAgentFile(
      {
        name: "scout",
        description: "Researches the web.",
        prompt: "You are Scout.",
        model: "sonnet",
        color: "blue",
        face: "grin",
        role: "Researcher",
        lead: false,
      },
      existing,
    );
    expect(contents).toContain("mcpServers:");
    expect(contents).not.toContain("lead:");
    expect(parseClaudeAgentFile(contents, "/a/scout.md", "scout")).toEqual({
      name: "scout",
      description: "Researches the web.",
      prompt: "You are Scout.",
      model: "sonnet",
      color: "blue",
      face: "grin",
      role: "Researcher",
      filePath: "/a/scout.md",
    });
  });

  it("writes a sidekick roster as a YAML list and reads it back as JSON", () => {
    const sidekicks = JSON.stringify([
      { name: "Pip", role: "Checks sources", face: { accessory: "cap" }, source: "user" },
      { name: "Moss" },
    ]);
    const contents = renderClaudeAgentFile(
      { name: "scout", description: "Researches.", prompt: "Look.", sidekicks },
      null,
    );
    expect(contents).toContain("sidekicks:\n  - name: Pip");
    expect(JSON.parse(parseClaudeAgentFile(contents, "/a/scout.md", "scout")!.sidekicks!)).toEqual(
      JSON.parse(sidekicks),
    );
    expect(
      parseClaudeAgentFile("---\nname: x\nsidekicks: oops\n---\n", "/a/x.md", "x"),
    ).not.toHaveProperty("sidekicks");
  });

  it("writes a custom portrait as a YAML map and reads it back as JSON", () => {
    const portrait = JSON.stringify({ skin: "#efc4a0", outfit: "suit", outfitColor: "#1c1c22" });
    const contents = renderClaudeAgentFile(
      { name: "vito", description: "Leads.", prompt: "Plan.", portrait },
      null,
    );
    expect(contents).toContain("portrait:\n  skin:");
    expect(JSON.parse(parseClaudeAgentFile(contents, "/a/vito.md", "vito")!.portrait!)).toEqual(
      JSON.parse(portrait),
    );
    expect(
      parseClaudeAgentFile("---\nname: x\nportrait: oops\n---\n", "/a/x.md", "x"),
    ).not.toHaveProperty("portrait");
  });

  it("reads a custom face file and skips broken ones", () => {
    const face = parseCustomFace(
      "pirate-captain",
      JSON.stringify({ name: " Pirate Captain ", portrait: { skin: "#e0a070", beard: "full" } }),
    );
    expect(face?.name).toBe("Pirate Captain");
    expect(JSON.parse(face?.portrait ?? "{}").beard).toBe("full");
    expect(parseCustomFace("Bad Name", JSON.stringify({ name: "x", portrait: {} }))).toBeNull();
    expect(parseCustomFace("ok", "not json")).toBeNull();
    expect(parseCustomFace("ok", JSON.stringify({ portrait: { skin: "#fff" } }))).toBeNull();
  });

  it("reads a face style only when the eyes and mouth land on the face", () => {
    const rows = (width: number) =>
      Array.from({ length: 24 }, (_, y) =>
        y >= 3 && y <= 20
          ? ".".repeat(12 - width) + "f".repeat(width * 2) + ".".repeat(12 - width)
          : ".".repeat(24),
      );
    expect(parseFaceStyle("wide", JSON.stringify({ name: "Wide", rows: rows(9) }))?.name).toBe(
      "Wide",
    );
    expect(parseFaceStyle("thin", JSON.stringify({ name: "Thin", rows: rows(4) }))).toBeNull();
    expect(
      parseFaceStyle("short", JSON.stringify({ name: "Short", rows: rows(9).slice(1) })),
    ).toBeNull();
  });

  it("skips files whose name Claude Code would reject", () => {
    expect(parseClaudeAgentFile("---\nname: Not Valid\n---\nx", "/a/x.md", "x")).toBeNull();
  });

  it("falls back to the file name when the frontmatter has none", () => {
    expect(parseClaudeAgentFile("Just a prompt", "/a/helper.md", "helper")?.name).toBe("helper");
  });

  it("runs a tagged or bracket-titled thread as its agent, and gives the lead its crew", () => {
    const agents = [
      { name: "atlas", description: "Leads.", prompt: "Plan first.", lead: true, filePath: "a" },
      { name: "scout", description: "Researches.", prompt: "Cite sources.", filePath: "s" },
    ];
    const lead = claudeAgentInstructions(agents, { title: "Fix it", tags: ["agent:atlas"] });
    expect(lead).toContain("you are Atlas");
    expect(lead).toContain("- Scout: Researches.");
    expect(lead).toContain('"[Scout] Research pricing pages"');
    const delegated = claudeAgentInstructions(agents, {
      title: "[Scout] Find docs",
      tags: ["agent:atlas"],
    });
    expect(delegated).toContain("you are Scout");
    expect(delegated).not.toContain("Your crew");
    const plain = claudeAgentInstructions(agents, { title: "Fix the build" });
    expect(plain).toContain("- Scout: Researches.");
    expect(plain).toContain("delegate_task");
    expect(claudeAgentInstructions([], { title: "Fix the build" })).toBeUndefined();
  });

  it("limits built-in tools to the agent file's list, keeping the ones VZN runs on", () => {
    expect(claudeAgentBuiltInTools(undefined)).toBeUndefined();
    expect(claudeAgentBuiltInTools({})).toBeUndefined();
    expect(claudeAgentBuiltInTools({ tools: "*" })).toBeUndefined();
    const tools = claudeAgentBuiltInTools({
      tools: "Read, Grep, Glob, Bash(git:*), mcp__github__get_pr",
    });
    expect(tools).toEqual(expect.arrayContaining(["Read", "Grep", "Glob", "Bash", "ToolSearch"]));
    expect(tools).not.toContain("Edit");
    expect(tools?.some((tool) => tool.startsWith("mcp__"))).toBe(false);
  });

  it("opens lead and crew-aware chats with the hard handoff rule and a handoff card", () => {
    const agents = [
      { name: "atlas", description: "Leads.", prompt: "Plan first.", lead: true, filePath: "a" },
      { name: "thanos", description: "Security.", prompt: "Audit.", filePath: "t" },
    ];
    const plain = claudeAgentInstructions(agents, { title: "VZN" })!;
    expect(plain.startsWith("Hard rule: any work for a crew agent (Atlas, Thanos)")).toBe(true);
    expect(plain).toContain("Never run a crew agent as an inline or hidden sub-agent");
    expect(plain).toContain('{"type":"handoff","items":[{"agent":"atlas"');
    const lead = claudeAgentInstructions(agents, { title: "Fix it", tags: ["agent:atlas"] })!;
    expect(lead.startsWith("Hard rule: any work for a crew agent (Thanos)")).toBe(true);
    const member = claudeAgentInstructions(agents, { title: "[Thanos] Audit" })!;
    expect(member).not.toContain("Hard rule");
  });
});

describe("sharesAgentsWithInstalledApp", () => {
  const shares = (vznHome: string, agentsDirectory: string) =>
    sharesAgentsWithInstalledApp(agentsDirectory).pipe(
      Effect.provideService(VznHomeDirectory, vznHome),
      Effect.provideService(HostProcess.HomeDirectory, "/home/ada"),
      Effect.provide(NodeServices.layer),
    );

  effectIt.effect("flags a dev home writing to the user's own agents folder", () =>
    Effect.gen(function* () {
      expect(yield* shares("/home/ada/.vzn-dev", "/home/ada/.claude/agents")).toBe(true);
      expect(yield* shares("/home/ada/.vzn", "/home/ada/.claude/agents")).toBe(false);
      expect(yield* shares("/home/ada/.vzn-dev", "/home/ada/.claude-dev/agents")).toBe(false);
    }),
  );
});

describe("designed sidekicks", () => {
  // The agents folder is read from CLAUDE_CONFIG_DIR, so the test points it at a temp folder.
  let directory = "";
  let previous: string | undefined;
  beforeAll(() => {
    directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-agents-"));
    previous = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = directory;
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
    NodeFS.rmSync(directory, { recursive: true, force: true });
  });

  effectIt.effect("writes a designed roster only into an agent that still has none", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = path.join(directory, "agents", "scout.md");
      yield* fileSystem.makeDirectory(path.join(directory, "agents"), { recursive: true });
      // Edited by the user while the design ran: a new description the stale copy lacks.
      yield* fileSystem.writeFileString(
        file,
        "---\nname: scout\ndescription: Edited meanwhile.\n---\n\nNew prompt\n",
      );
      const stale = { name: "scout", description: "Old.", prompt: "Old prompt" };
      const roster = JSON.stringify([{ name: "Pip" }]);
      yield* saveClaudeAgent({ agent: { ...stale, sidekicks: roster }, onlyNewSidekicks: true });
      const written = yield* fileSystem.readFileString(file);
      expect(written).toContain("description: Edited meanwhile.");
      expect(written).toContain("New prompt");
      expect(written).toContain("- name: Pip");
      // A roster saved since is never replaced.
      yield* saveClaudeAgent({
        agent: { ...stale, sidekicks: JSON.stringify([{ name: "Other" }]) },
        onlyNewSidekicks: true,
      });
      expect(yield* fileSystem.readFileString(file)).not.toContain("Other");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  effectIt.effect("finds the agent a bracket title names, with its model", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fileSystem.makeDirectory(path.join(directory, "agents"), { recursive: true });
      yield* fileSystem.writeFileString(
        path.join(directory, "agents", "night-owl.md"),
        "---\nname: night-owl\ndescription: Reviews.\nmodel: sonnet\ntools: Read, Grep\n---\n\nReview.\n",
      );
      const agent = yield* claudeAgentForTitle("[Night Owl] Review PR 12");
      expect(agent?.model).toBe("sonnet");
      expect(agent?.tools).toBe("Read, Grep");
      expect(yield* claudeAgentForTitle("Review PR 12")).toBeUndefined();
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  effectIt.effect("updates a starter prompt only while the file still holds the one read", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = path.join(directory, "agents", "homelander.md");
      yield* fileSystem.makeDirectory(path.join(directory, "agents"), { recursive: true });
      const agent = { name: "homelander", description: "Lead.", prompt: "Current prompt." };
      // The user edited the file after the list was read: the update leaves it alone.
      yield* fileSystem.writeFileString(
        file,
        "---\nname: homelander\ndescription: Lead.\n---\n\nMy own prompt\n",
      );
      yield* saveClaudeAgent({ agent, expectedPrompt: "Old prompt." });
      expect(yield* fileSystem.readFileString(file)).toContain("My own prompt");
      // Still the prompt read: it is replaced.
      yield* fileSystem.writeFileString(
        file,
        "---\nname: homelander\ndescription: Lead.\n---\n\nOld prompt.\n",
      );
      yield* saveClaudeAgent({ agent, expectedPrompt: "Old prompt." });
      expect(yield* fileSystem.readFileString(file)).toContain("Current prompt.");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("Space main chat instructions", () => {
  const notes = {
    instructions: "",
    memory: "",
    goal: "",
    autoMemory: true,
    confirmMemory: true,
    threadModel: "",
    memoryPath: "/home/user/.claude/vzn/projects/acme/memory.md",
  };
  const thread = { title: "VZN", projectId: "acme", tags: ["vzn:coordinator"] };

  it("tells only the main chat how to stay lean and read Space updates", () => {
    const main = threadInstructions({
      agents: [],
      thread,
      spaceMainChat: true,
      notes,
      modsGuidePath: "/mods.md",
    });
    const other = threadInstructions({ agents: [], thread, notes, modsGuidePath: "/mods.md" });
    expect(main).toContain(SPACE_MAIN_CHAT_INSTRUCTIONS);
    expect(other).not.toContain(SPACE_MAIN_CHAT_INSTRUCTIONS);
  });

  it("gives every lead, built-in or custom, the short-replies-plus-cards rule", () => {
    const agents = [
      { name: "nova", description: "Leads.", prompt: "Plan.", lead: true, filePath: "n" },
      { name: "bob", description: "Builds.", prompt: "Build.", filePath: "b" },
    ];
    const at = (input: Partial<Parameters<typeof threadInstructions>[0]>) =>
      threadInstructions({ agents, thread, notes, modsGuidePath: "/mods.md", ...input });
    expect(at({ spaceMainChat: true })).toContain(LEAD_REPLY_INSTRUCTIONS);
    expect(at({ thread: { title: "Plan the week", tags: ["agent:nova"] } })).toContain(
      LEAD_REPLY_INSTRUCTIONS,
    );
    expect(at({ thread: { title: "[Bob] Fix it", tags: ["agent:nova"] } })).not.toContain(
      LEAD_REPLY_INSTRUCTIONS,
    );
    expect(LEAD_REPLY_INSTRUCTIONS).toContain("1-3 short sentences plus the cards above");
    expect(LEAD_REPLY_INSTRUCTIONS).toContain('never a bare "PR <url>, head <sha>" line');
    expect(LEAD_REPLY_INSTRUCTIONS).toContain("`vzn-status`");
    expect(LEAD_REPLY_INSTRUCTIONS).toContain("replaces their update cards");
    // A lead whose project has no repository is not offered the tool.
    expect(LEAD_REPLY_INSTRUCTIONS).toContain("ask the user to press Merge on GitHub");
    expect(LEAD_REPLY_INSTRUCTIONS).toContain("A card tap, even Merge, is never approval");
  });

  // regression: a main chat whose lead is a custom agent from ~/.claude/agents (not marked lead),
  // or no agent at all, wrote plain text because nothing told it the card format.
  it("gives every Space main chat the lead block, whatever agent it runs as", () => {
    const kratos = {
      name: "kratos",
      description: "Lead agent.",
      prompt: "Plan and hand off.",
      filePath: "/home/user/.claude/agents/kratos.md",
    };
    const bob = { name: "bob", description: "Builds.", prompt: "Build.", filePath: "b" };
    const keys = (input: Partial<Parameters<typeof threadInstructionSections>[0]>) =>
      threadInstructionSections({
        agents: [kratos, bob],
        thread,
        notes,
        modsGuidePath: "/mods.md",
        ...input,
      }).map((section) => section.key);
    // An older main chat: titled for its custom agent, only the coordinator tag.
    const oldMain = { title: "[Kratos] Coordinator", projectId: "acme", tags: ["vzn:coordinator"] };
    expect(keys({ thread: oldMain, spaceMainChat: true })).toEqual([
      "crew",
      "space",
      "lead",
      "project",
      "mods",
      "artifacts",
    ]);
    expect(keys({ agents: [], spaceMainChat: true })).toContain("lead");
    // A custom lead agent outside a Space leads too.
    expect(
      keys({
        agents: [{ ...kratos, lead: true }, bob],
        thread: { title: "Plan", tags: ["agent:kratos"] },
      }),
    ).toContain("lead");
    expect(keys({ thread: { title: "[Bob] Fix it" } })).not.toContain("lead");
  });

  it("joins its sections into the prompt text", () => {
    const input = { agents: [], thread, spaceMainChat: true, notes, modsGuidePath: "/mods.md" };
    expect(threadInstructions(input)).toBe(
      threadInstructionSections(input)
        .map((section) => section.text)
        .join("\n\n"),
    );
  });

  it("puts only the newest lines of a long memory into the prompt", () => {
    const memory = Array.from({ length: 1000 }, (_, i) => `- fact ${i}`).join("\n");
    const text = threadInstructions({
      agents: [],
      thread,
      notes: { ...notes, memory },
      modsGuidePath: "/mods.md",
    });
    expect(text).toContain("- fact 999");
    expect(text).not.toContain("- fact 0\n");
    expect(text).toContain("read the file for the rest");
    expect(text.length).toBeLessThan(memory.length);
  });
});
