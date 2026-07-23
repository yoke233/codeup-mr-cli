import { describe, expect, it } from "vitest";
import { CodeupError } from "./errors.js";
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
  readonly responses = new Map<string, unknown>();
  error: unknown;

  async call(tool: string, args: JsonObject, options: McpCallOptions): Promise<unknown> {
    this.calls.push({ tool, args, options });
    if (this.error) throw this.error;
    return this.responses.get(tool);
  }

  async close(): Promise<void> {}
}

class FakeOpenApi implements OpenApiPort {
  snapshot: ChangeRequestSnapshot = { status: "UNDER_REVIEW" };
  readonly reviewCalls: ReviewRequest[] = [];
  readonly mergeCalls: MergeRequest[] = [];
  getCalls = 0;

  async getChangeRequest(): Promise<ChangeRequestSnapshot> {
    this.getCalls += 1;
    return this.snapshot;
  }

  async reviewChangeRequest(
    _organizationId: string,
    _repositoryId: string,
    _localId: string,
    request: ReviewRequest,
  ): Promise<unknown> {
    this.reviewCalls.push(request);
    return { result: true };
  }

  async mergeChangeRequest(
    _organizationId: string,
    _repositoryId: string,
    _localId: string,
    request: MergeRequest,
  ): Promise<unknown> {
    this.mergeCalls.push(request);
    return { status: "MERGED" };
  }
}

const ref = { organizationId: "org", repositoryId: "repo", localId: "42" };

describe("CodeupMrModule", () => {
  it("通过 MCP 创建 MR 并只传入用户提供的可选字段", async () => {
    const mcp = new FakeMcp();
    const openApi = new FakeOpenApi();
    mcp.responses.set("create_change_request", {
      content: [{ type: "text", text: '{"localId":42}' }],
    });
    const module = new CodeupMrModule(mcp, openApi);

    await expect(
      module.create({
        organizationId: "org",
        repositoryId: "repo",
        title: "title",
        sourceBranch: "feature/x",
        targetBranch: "main",
      }),
    ).resolves.toEqual({ localId: 42 });
    expect(mcp.calls[0]).toEqual({
      tool: "create_change_request",
      args: {
        organizationId: "org",
        repositoryId: "repo",
        title: "title",
        sourceBranch: "feature/x",
        targetBranch: "main",
      },
      options: { write: true },
    });
  });

  it("评论时自动选择最新 patchset", async () => {
    const mcp = new FakeMcp();
    const openApi = new FakeOpenApi();
    mcp.responses.set("list_change_request_patch_sets", {
      structuredContent: {
        items: [
          { bizId: "patch-1", patchSetNo: 1 },
          { bizId: "patch-3", patchSetNo: 3 },
          { bizId: "patch-2", patchSetNo: 2 },
        ],
      },
    });
    mcp.responses.set("create_change_request_comment", { structuredContent: { id: "comment" } });
    const module = new CodeupMrModule(mcp, openApi);

    await expect(module.comment({ ...ref, content: "looks good" })).resolves.toEqual({ id: "comment" });
    expect(mcp.calls[1]?.args.patchset_biz_id).toBe("patch-3");
  });

  it("无法推断 patchset 时不执行评论写入", async () => {
    const mcp = new FakeMcp();
    mcp.responses.set("list_change_request_patch_sets", { structuredContent: { items: [] } });
    const module = new CodeupMrModule(mcp, new FakeOpenApi());

    await expect(module.comment({ ...ref, content: "comment" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    expect(mcp.calls).toHaveLength(1);
  });

  it("不会从任意嵌套对象猜测 patchset", async () => {
    const mcp = new FakeMcp();
    mcp.responses.set("list_change_request_patch_sets", {
      structuredContent: {
        unrelated: { bizId: "not-a-patchset", revision: 999 },
      },
    });
    const module = new CodeupMrModule(mcp, new FakeOpenApi());

    await expect(module.comment({ ...ref, content: "comment" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    expect(mcp.calls).toHaveLength(1);
  });

  it("MCP 写入网络中断时返回结果未知且不重试", async () => {
    const mcp = new FakeMcp();
    mcp.error = new Error("socket closed");
    const module = new CodeupMrModule(mcp, new FakeOpenApi());

    await expect(
      module.create({
        organizationId: "org",
        repositoryId: "repo",
        title: "title",
        sourceBranch: "source",
        targetBranch: "main",
      }),
    ).rejects.toMatchObject({ code: "EXTERNAL_OUTCOME_UNKNOWN" });
    expect(mcp.calls).toHaveLength(1);
  });

  it("MCP 写入收到网关 502 时返回结果未知且不重试", async () => {
    const mcp = new FakeMcp();
    mcp.error = new Error("HTTP 502 Bad Gateway");
    const module = new CodeupMrModule(mcp, new FakeOpenApi());

    await expect(
      module.create({
        organizationId: "org",
        repositoryId: "repo",
        title: "title",
        sourceBranch: "source",
        targetBranch: "main",
      }),
    ).rejects.toMatchObject({ code: "EXTERNAL_OUTCOME_UNKNOWN" });
    expect(mcp.calls).toHaveLength(1);
  });

  it("Approve 前重读 MR 并映射成 PASS", async () => {
    const openApi = new FakeOpenApi();
    const module = new CodeupMrModule(new FakeMcp(), openApi);

    await expect(module.review({ ...ref, action: "approve", comment: "ok" })).resolves.toEqual({
      result: true,
    });
    expect(openApi.getCalls).toBe(1);
    expect(openApi.reviewCalls).toEqual([{ opinion: "PASS", comment: "ok" }]);
  });

  it("MR 已关闭时拒绝 Review", async () => {
    const openApi = new FakeOpenApi();
    openApi.snapshot = { status: "CLOSED" };
    const module = new CodeupMrModule(new FakeMcp(), openApi);

    await expect(module.review({ ...ref, action: "approve" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(openApi.reviewCalls).toHaveLength(0);
  });

  it("MR 状态缺失时拒绝 Review", async () => {
    const openApi = new FakeOpenApi();
    openApi.snapshot = {};
    const module = new CodeupMrModule(new FakeMcp(), openApi);

    await expect(module.review({ ...ref, action: "approve" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(openApi.reviewCalls).toHaveLength(0);
  });

  it("未确认、冲突或合并条件失败时都不执行 Merge", async () => {
    const openApi = new FakeOpenApi();
    const module = new CodeupMrModule(new FakeMcp(), openApi);

    await expect(module.merge({ ...ref, method: "squash", confirmed: false })).rejects.toBeInstanceOf(
      CodeupError,
    );
    expect(openApi.getCalls).toBe(0);

    openApi.snapshot = { status: "TO_BE_MERGED", conflictCheckStatus: "HAS_CONFLICT" };
    await expect(module.merge({ ...ref, method: "squash", confirmed: true })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    openApi.snapshot = {
      status: "TO_BE_MERGED",
      conflictCheckStatus: "NO_CONFLICT",
      allRequirementsPass: false,
    };
    await expect(module.merge({ ...ref, method: "squash", confirmed: true })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(openApi.mergeCalls).toHaveLength(0);
  });

  it("确认且条件通过后执行一次 Merge", async () => {
    const openApi = new FakeOpenApi();
    openApi.snapshot = {
      status: "TO_BE_MERGED",
      conflictCheckStatus: "NO_CONFLICT",
      allRequirementsPass: true,
    };
    const module = new CodeupMrModule(new FakeMcp(), openApi);

    await expect(
      module.merge({
        ...ref,
        method: "squash",
        confirmed: true,
        message: "merge",
        removeSourceBranch: true,
      }),
    ).resolves.toEqual({ status: "MERGED" });
    expect(openApi.getCalls).toBe(1);
    expect(openApi.mergeCalls).toEqual([
      { mergeType: "squash", mergeMessage: "merge", removeSourceBranch: true },
    ]);
  });

  it("Merge 门禁字段缺失时 fail closed", async () => {
    const openApi = new FakeOpenApi();
    openApi.snapshot = { status: "TO_BE_MERGED" };
    const module = new CodeupMrModule(new FakeMcp(), openApi);

    await expect(module.merge({ ...ref, method: "squash", confirmed: true })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(openApi.mergeCalls).toHaveLength(0);
  });
});
