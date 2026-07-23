import { describe, expect, it } from "vitest";
import { ensureMcpSuccess } from "./mcp-adapter.js";

describe("MCP result handling", () => {
  it("isError=true 的业务失败不会以成功退出", () => {
    expect(() =>
      ensureMcpSuccess(
        {
          isError: true,
          content: [{ type: "text", text: '{"message":"invalid request"}' }],
        },
        "create_change_request",
      ),
    ).toThrow(expect.objectContaining({ code: "EXTERNAL_UNAVAILABLE" }));
  });

  it("正常结果原样返回", () => {
    const result = { content: [{ type: "text", text: "ok" }] };
    expect(ensureMcpSuccess(result, "get_change_request")).toBe(result);
  });

  it.each(["request timeout", "HTTP 502 bad gateway"])(
    "写工具的 MCP isError 传输故障被视为结果未知: %s",
    (message) => {
      expect(() =>
        ensureMcpSuccess(
          {
            isError: true,
            content: [{ type: "text", text: JSON.stringify({ message }) }],
          },
          "create_change_request",
          true,
        ),
      ).toThrow(expect.objectContaining({ code: "EXTERNAL_OUTCOME_UNKNOWN" }));
    },
  );
});
