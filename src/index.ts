#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { runCli, usage, type CliIo } from "./cli.js";
import { loadConfig } from "./config.js";
import { CodeupError, errorMessage } from "./errors.js";
import { YunxiaoMcpAdapter } from "./mcp-adapter.js";
import { CodeupMrModule } from "./mr-module.js";
import { CodeupOpenApiAdapter } from "./openapi-adapter.js";

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "--version" || argv[0] === "-v")) {
    process.stdout.write("0.1.1\n");
    return 0;
  }
  if (
    argv.length === 0 ||
    (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) ||
    (argv.length === 3 &&
      (argv[0] === "mr" || argv[0] === "organization") &&
      (argv[2] === "--help" || argv[2] === "-h"))
  ) {
    process.stdout.write(usage);
    return 0;
  }

  const config = loadConfig();
  const mcp = new YunxiaoMcpAdapter({
    endpoint: config.mcpUrl,
    token: config.token,
    timeoutMs: config.timeoutMs,
  });
  const openApi = new CodeupOpenApiAdapter({
    baseUrl: config.apiBaseUrl,
    token: config.token,
    ...(config.humanToken === undefined ? {} : { humanToken: config.humanToken }),
    mode: config.apiMode,
    timeoutMs: config.timeoutMs,
  });
  const module = new CodeupMrModule(mcp, openApi);
  const io: CliIo = {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    isInteractive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    async confirm(question) {
      const prompt = createInterface({ input: stdin, output: stdout });
      try {
        const answer = await prompt.question(question);
        return /^(y|yes)$/i.test(answer.trim());
      } finally {
        prompt.close();
      }
    },
  };

  try {
    return await runCli(argv, module, config, io);
  } finally {
    try {
      await module.close();
    } catch (error) {
      io.stderr(`警告：关闭 MCP 连接失败：${errorMessage(error)}\n`);
    }
  }
}

main()
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    if (error instanceof CodeupError) {
      process.stderr.write(`${JSON.stringify({ error: { code: error.code, message: error.message, details: error.details } })}\n`);
      process.exitCode = error.exitCode;
      return;
    }
    process.stderr.write(`${JSON.stringify({ error: { code: "UNEXPECTED", message: errorMessage(error) } })}\n`);
    process.exitCode = 1;
  });
