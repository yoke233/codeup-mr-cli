import { describe, expect, it } from "vitest";
import { runCli, type CliIo } from "./cli.js";
import type { CodeupConfig } from "./config.js";
import { CodeupMrModule } from "./mr-module.js";
import type {
  ChangeRequestSnapshot,
  JsonObject,
  McpCallOptions,
  McpPort,
  MergeRequest,
  OpenApiPort,
  ReviewRequest,
} from "./types.js";

class FakeMcp implements McpPort {
  readonly calls: Array<{ tool: string; args: JsonObject; options: McpCallOptions }> = [];

  async call(tool: string, args: JsonObject, options: McpCallOptions): Promise<unknown> {
    this.calls.push({ tool, args, options });
    if (tool === "get_current_organization_info") {
      return { structuredContent: { lastOrganization: "auto-org", userName: "tester" } };
    }
    if (tool === "get_user_organizations") {
      return { structuredContent: [{ id: "auto-org", name: "Example" }] };
    }
    return { structuredContent: { ok: true } };
  }

  async close(): Promise<void> {}
}

class FakeOpenApi implements OpenApiPort {
  readonly merges: MergeRequest[] = [];

  async getChangeRequest(): Promise<ChangeRequestSnapshot> {
    return {
      status: "TO_BE_MERGED",
      conflictCheckStatus: "NO_CONFLICT",
      allRequirementsPass: true,
    };
  }

  async reviewChangeRequest(
    _organizationId: string,
    _repositoryId: string,
    _localId: string,
    _request: ReviewRequest,
  ): Promise<unknown> {
    return { result: true };
  }

  async mergeChangeRequest(
    _organizationId: string,
    _repositoryId: string,
    _localId: string,
    request: MergeRequest,
  ): Promise<unknown> {
    this.merges.push(request);
    return { status: "MERGED" };
  }
}

const config: CodeupConfig = {
  token: "unused",
  mcpUrl: "https://example.test/mcp",
  apiBaseUrl: "https://example.test",
  apiMode: "central",
  timeoutMs: 1_000,
  defaultOrganizationId: "default-org",
  defaultRepositoryId: "default-repo",
};

function io(interactive = false): CliIo & { output: string[] } {
  const output: string[] = [];
  return {
    output,
    stdout: (text) => output.push(text),
    stderr: () => {},
    isInteractive: interactive,
    confirm: async () => true,
  };
}

describe("codeup CLI", () => {
  it("list 使用环境默认组织和仓库并解析分页", async () => {
    const mcp = new FakeMcp();
    const module = new CodeupMrModule(mcp, new FakeOpenApi());

    await runCli(["mr", "list", "--state", "opened", "--page", "2"], module, config, io());

    expect(mcp.calls[0]).toMatchObject({
      tool: "list_change_requests",
      args: { organizationId: "default-org", projectIds: "default-repo", state: "opened", page: 2 },
    });
  });

  it("未配置组织时通过 organization-management 自动获取", async () => {
    const mcp = new FakeMcp();
    const module = new CodeupMrModule(mcp, new FakeOpenApi());
    const configWithoutOrganization = { ...config };
    delete configWithoutOrganization.defaultOrganizationId;

    await runCli(["mr", "list"], module, configWithoutOrganization, io());

    expect(mcp.calls.map((call) => call.tool)).toEqual([
      "get_current_organization_info",
      "list_change_requests",
    ]);
    expect(mcp.calls[1]?.args.organizationId).toBe("auto-org");
  });

  it("organization current 和 list 暴露只读组织查询", async () => {
    const mcp = new FakeMcp();
    const module = new CodeupMrModule(mcp, new FakeOpenApi());
    const currentOutput = io();
    const listOutput = io();

    await runCli(["organization", "current"], module, config, currentOutput);
    await runCli(["organization", "list"], module, config, listOutput);

    expect(mcp.calls.map((call) => call.tool)).toEqual([
      "get_current_organization_info",
      "get_user_organizations",
    ]);
    expect(currentOutput.output.join("")).toContain('"lastOrganization": "auto-org"');
    expect(listOutput.output.join("")).toContain('"name": "Example"');
  });

  it("organization 子命令 help 不访问 MCP", async () => {
    const mcp = new FakeMcp();
    const module = new CodeupMrModule(mcp, new FakeOpenApi());
    const output = io();

    await runCli(["organization", "current", "--help"], module, config, output);

    expect(mcp.calls).toHaveLength(0);
    expect(output.output.join("")).toContain("codeup organization current");
  });

  it("非交互 Merge 被拒绝且不写入", async () => {
    const openApi = new FakeOpenApi();
    const module = new CodeupMrModule(new FakeMcp(), openApi);

    await expect(runCli(["mr", "merge", "--mr", "8"], module, config, io())).rejects.toMatchObject({
      code: "CONFIRMATION_REQUIRED",
    });
    expect(openApi.merges).toHaveLength(0);
  });

  it("交互确认后 Merge 使用默认 squash 并输出结果", async () => {
    const openApi = new FakeOpenApi();
    const module = new CodeupMrModule(new FakeMcp(), openApi);
    const output = io(true);

    await expect(
      runCli(["mr", "merge", "--mr", "8"], module, config, output),
    ).resolves.toBe(0);
    expect(openApi.merges).toEqual([{ mergeType: "squash" }]);
    expect(output.output.join("")).toContain('"status": "MERGED"');
  });

  it("正文等于 --help 时仍执行命令", async () => {
    const mcp = new FakeMcp();
    const module = new CodeupMrModule(mcp, new FakeOpenApi());

    await runCli(
      ["mr", "comment", "--mr", "8", "--patchset-id", "patch", "--body=--help"],
      module,
      config,
      io(),
    );

    expect(mcp.calls[0]?.tool).toBe("create_change_request_comment");
    expect(mcp.calls[0]?.args.content).toBe("--help");
  });

  it("body file 不可读时返回稳定参数错误", async () => {
    const module = new CodeupMrModule(new FakeMcp(), new FakeOpenApi());
    await expect(
      runCli(
        ["mr", "comment", "--mr", "8", "--body-file", "Z:\\missing\\body.txt"],
        module,
        config,
        io(),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
