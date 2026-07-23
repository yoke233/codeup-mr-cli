import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("优先读取推荐的云效环境变量，并兼容旧变量", () => {
    const config = loadConfig({
      YUNXIAO_ACCESS_TOKEN: "preferred",
      YUNXIAO_ORGANIZATION_ID: "preferred-org",
      ALIBABA_CLOUD_YUNXIAO_ACCESS_TOKEN: "legacy",
      ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN: "human-only",
      ALIBABA_CLOUD_YUNXIAO_ORGANIZATION_ID: "legacy-org",
      CODEUP_ORGANIZATION_ID: "fallback-org",
    });
    expect(config.token).toBe("preferred");
    expect(config.defaultOrganizationId).toBe("preferred-org");
    expect(config.humanToken).toBe("human-only");
  });

  it("不允许无 token 或无效 API mode", () => {
    expect(() => loadConfig({})).toThrow(/YUNXIAO_ACCESS_TOKEN/);
    expect(() =>
      loadConfig({ YUNXIAO_ACCESS_TOKEN: "token", CODEUP_API_MODE: "invalid" }),
    ).toThrow(/central/);
  });

  it("默认 MCP endpoint 同时启用组织和代码工具集", () => {
    const config = loadConfig({ YUNXIAO_ACCESS_TOKEN: "token" });
    expect(config.mcpUrl).toContain(
      "toolsets=organization-management,code-management",
    );
  });

  it("拒绝会泄露 PAT 的非 HTTPS 端点", () => {
    expect(() =>
      loadConfig({
        YUNXIAO_ACCESS_TOKEN: "token",
        CODEUP_MCP_URL: "http://example.test/mcp",
      }),
    ).toThrow(/https/);
    expect(() =>
      loadConfig({
        YUNXIAO_ACCESS_TOKEN: "token",
        CODEUP_API_BASE_URL: "not-a-url",
      }),
    ).toThrow(/URL/);
  });
});
