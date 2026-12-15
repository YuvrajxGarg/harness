// @effect-diagnostics nodeBuiltinImport:off - The computer-use server is a plain Node process that starts in milliseconds.
import * as NodeReadline from "node:readline";

export interface McpTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export type McpContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

export interface McpToolResult {
  readonly content: ReadonlyArray<McpContent>;
  readonly isError?: boolean;
}

export interface McpServer {
  readonly name: string;
  readonly version: string;
  readonly tools: ReadonlyArray<McpTool>;
  readonly call: (name: string, args: Readonly<Record<string, unknown>>) => Promise<McpToolResult>;
}

interface JsonRpcRequest {
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Answers one JSON-RPC message; undefined for notifications, which get no reply. */
export async function handleMcpMessage(server: McpServer, message: JsonRpcRequest) {
  if (message.id === undefined || message.id === null) return undefined;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
  switch (message.method) {
    case "initialize":
      return reply({
        protocolVersion:
          typeof message.params?.protocolVersion === "string"
            ? message.params.protocolVersion
            : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: server.name, version: server.version },
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: server.tools });
    case "tools/call": {
      const name = typeof message.params?.name === "string" ? message.params.name : "";
      const args = message.params?.arguments;
      try {
        return reply(
          await server.call(
            name,
            typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {},
          ),
        );
      } catch (error) {
        return reply({
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
          isError: true,
        });
      }
    }
    default:
      return {
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: `Method not found: ${message.method}` },
      };
  }
}

/** Serves MCP over newline-delimited JSON on stdin and stdout, one call at a time. */
export function serveMcpStdio(server: McpServer) {
  const lines = NodeReadline.createInterface({ input: process.stdin });
  let queue = Promise.resolve();
  lines.on("line", (line) => {
    if (line.trim() === "") return;
    queue = queue.then(async () => {
      let message: JsonRpcRequest;
      try {
        message = JSON.parse(line) as JsonRpcRequest;
      } catch {
        return;
      }
      const response = await handleMcpMessage(server, message);
      if (response !== undefined) process.stdout.write(`${JSON.stringify(response)}\n`);
    });
  });
  lines.on("close", () => {
    void queue.then(() => process.exit(0));
  });
}
