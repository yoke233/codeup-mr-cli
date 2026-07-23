import { describe, expect, it, vi } from "vitest";
import { CodeupOpenApiAdapter } from "./openapi-adapter.js";

function adapter(fetchImpl: typeof fetch, mode: "central" | "region" = "central") {
  return new CodeupOpenApiAdapter({
    baseUrl: "https://example.test",
    token: "secret-token",
    humanToken: "human-secret-token",
    mode,
    timeoutMs: 1_000,
    fetch: fetchImpl,
  });
}

describe("CodeupOpenApiAdapter", () => {
  it("中心站路径正确编码仓库全路径且使用云效 token header", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: "UNDER_REVIEW" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await adapter(fetchImpl).getChangeRequest("org", "group/repo", "42");

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://example.test/oapi/v1/codeup/organizations/org/repositories/group%2Frepo/changeRequests/42",
    );
    expect(new Headers(init?.headers).get("x-yunxiao-token")).toBe("secret-token");
  });

  it("Region 站 review 映射 body 且不包含组织路径段", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ result: true }), { status: 200 }),
    );

    await adapter(fetchImpl, "region").reviewChangeRequest("ignored", "123", "7", {
      opinion: "NOT_PASS",
      comment: "needs work",
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://example.test/oapi/v1/codeup/repositories/123/changeRequests/7/review",
    );
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("x-yunxiao-token")).toBe("human-secret-token");
    expect(JSON.parse(String(init?.body))).toEqual({
      reviewComment: "needs work",
      reviewOpinion: "NOT_PASS",
    });
  });

  it("Merge 网络失败被分类为外部结果未知且只请求一次", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("network down"));

    await expect(
      adapter(fetchImpl).mergeChangeRequest("org", "repo", "1", { mergeType: "squash" }),
    ).rejects.toMatchObject({ code: "EXTERNAL_OUTCOME_UNKNOWN" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("HTTP 权限和冲突错误映射为稳定错误", async () => {
    const forbidden = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: "denied" }), { status: 403 }),
    );
    await expect(adapter(forbidden).getChangeRequest("org", "repo", "1")).rejects.toMatchObject({
      code: "AUTH",
    });

    const conflict = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: "conflict" }), { status: 409 }),
    );
    await expect(
      adapter(conflict).mergeChangeRequest("org", "repo", "1", { mergeType: "rebase" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("Review 的 HTTP 200 业务失败不会被当作成功", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ result: false }), { status: 200 }),
    );
    await expect(
      adapter(fetchImpl).reviewChangeRequest("org", "repo", "1", { opinion: "PASS" }),
    ).rejects.toMatchObject({ code: "EXTERNAL_UNAVAILABLE" });
  });

  it("Review 的 HTTP 200 空响应被视为结果未知", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await expect(
      adapter(fetchImpl).reviewChangeRequest("org", "repo", "1", { opinion: "PASS" }),
    ).rejects.toMatchObject({ code: "EXTERNAL_OUTCOME_UNKNOWN" });
  });

  it("POST 502 被视为结果未知", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: "bad gateway" }), { status: 502 }),
    );
    await expect(
      adapter(fetchImpl).mergeChangeRequest("org", "repo", "1", { mergeType: "squash" }),
    ).rejects.toMatchObject({ code: "EXTERNAL_OUTCOME_UNKNOWN" });
  });

  it("Merge 的显式 result=false 优先于矛盾的成功字段", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ result: false, status: "MERGED", mergedRevision: "unexpected" }),
        { status: 200 },
      ),
    );
    await expect(
      adapter(fetchImpl).mergeChangeRequest("org", "repo", "1", { mergeType: "squash" }),
    ).rejects.toMatchObject({ code: "EXTERNAL_UNAVAILABLE" });
  });

  it("Merge 的 HTTP 200 未知响应被视为结果未知", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ result: true }), { status: 200 }),
    );
    await expect(
      adapter(fetchImpl).mergeChangeRequest("org", "repo", "1", { mergeType: "squash" }),
    ).rejects.toMatchObject({ code: "EXTERNAL_OUTCOME_UNKNOWN" });
  });
});
