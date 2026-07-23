import { createRuntime, type Runtime, type ServerDefinition } from "mcporter";
import { CodeupError, classifyExternalError } from "./errors.js";
import type { JsonObject, McpCallOptions, McpPort } from "./types.js";

const allowedTools = [
  "get_current_organization_info",
  "get_user_organizations",
  "create_change_request",
  "list_change_requests",
  "get_change_request",
  "create_change_request_comment",
  "list_change_request_patch_sets",
] as const;

export interface YunxiaoMcpOptions {
  endpoint: string;
  token: string;
  timeoutMs: number;
}

export class YunxiaoMcpAdapter implements McpPort {
  private runtimePromise: Promise<Runtime> | undefined;

  constructor(private readonly options: YunxiaoMcpOptions) {}

  private getRuntime(): Promise<Runtime> {
    this.runtimePromise ??= createRuntime({
      clientInfo: { name: "codeup-mr-cli", version: "0.1.1" },
      servers: [this.serverDefinition()],
    });
    return this.runtimePromise;
  }

  private serverDefinition(): ServerDefinition {
    return {
      name: "yunxiao",
      command: {
        kind: "http",
        url: new URL(this.options.endpoint),
        headers: { Authorization: `Bearer ${this.options.token}` },
      },
      lifecycle: { mode: "ephemeral" },
      allowedTools,
    };
  }

  async call(tool: string, args: JsonObject, options: McpCallOptions): Promise<unknown> {
    try {
      const runtime = await this.getRuntime();
      const result = await runtime.callTool("yunxiao", tool, {
        args,
        timeoutMs: this.options.timeoutMs,
        disableOAuth: true,
      });
      return ensureMcpSuccess(result, tool, options.write);
    } catch (error) {
      throw classifyExternalError(error, `MCP ${tool}`, options.write);
    }
  }

  async close(): Promise<void> {
    if (!this.runtimePromise) return;
    const runtime = await this.runtimePromise;
    await runtime.close();
    this.runtimePromise = undefined;
  }
}

export function ensureMcpSuccess(result: unknown, tool: string, write = false): unknown {
  if (
    result &&
    typeof result === "object" &&
    (result as Record<string, unknown>).isError === true
  ) {
    const detail = unwrapMcpResult(result);
    const detailMessage =
      typeof detail === "string"
        ? detail
        : (() => {
            try {
              return JSON.stringify(detail);
            } catch {
              return String(detail);
            }
          })();
    const classified = classifyExternalError(
      new Error(`MCP 返回错误: ${detailMessage}`),
      `MCP ${tool}`,
      write,
    );
    throw new CodeupError(classified.code, classified.message, detail, { cause: classified });
  }
  return result;
}

function parseText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function unwrapMcpResult(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const record = value as JsonObject;
  if (record.structuredContent !== undefined) return record.structuredContent;
  if (!Array.isArray(record.content)) return value;

  const textItems = record.content
    .filter(
      (item): item is { type: "text"; text: string } =>
        typeof item === "object" &&
        item !== null &&
        (item as JsonObject).type === "text" &&
        typeof (item as JsonObject).text === "string",
    )
    .map((item) => parseText(item.text));

  if (textItems.length === 1) return textItems[0];
  if (textItems.length > 1) return textItems;
  return value;
}
