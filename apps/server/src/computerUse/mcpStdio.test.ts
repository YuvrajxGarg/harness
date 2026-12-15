import { assert, describe, it } from "@effect/vitest";

import { handleMcpMessage, type McpServer } from "./mcpStdio.ts";

const resultOf = (response: Awaited<ReturnType<typeof handleMcpMessage>>) =>
  response !== undefined && "result" in response ? response.result : undefined;

const server: McpServer = {
  name: "vzn-computer",
  version: "1.0.0",
  tools: [{ name: "computer", description: "Drive", inputSchema: { type: "object" } }],
  call: async (name) => {
    if (name === "broken") throw new Error("No screen");
    return { content: [{ type: "text", text: `ran ${name}` }] };
  },
};

describe("handleMcpMessage", () => {
  it("answers the client's protocol version and lists the tools", async () => {
    const init = await handleMcpMessage(server, {
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    assert.deepInclude(resultOf(init) as object, { protocolVersion: "2025-03-26" });
    const list = await handleMcpMessage(server, { id: 2, method: "tools/list" });
    assert.deepEqual(resultOf(list), { tools: server.tools });
  });

  it("returns a failed call as a tool error, not a protocol error", async () => {
    const result = await handleMcpMessage(server, {
      id: 3,
      method: "tools/call",
      params: { name: "broken", arguments: {} },
    });
    assert.deepEqual(resultOf(result), {
      content: [{ type: "text", text: "No screen" }],
      isError: true,
    });
  });

  it("does not reply to notifications and rejects unknown methods", async () => {
    assert.isUndefined(await handleMcpMessage(server, { method: "notifications/initialized" }));
    const unknown = await handleMcpMessage(server, { id: 4, method: "resources/list" });
    assert.equal((unknown as { error: { code: number } }).error.code, -32601);
  });
});
