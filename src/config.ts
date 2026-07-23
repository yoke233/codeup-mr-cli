import { CodeupError } from "./errors.js";

export interface CodeupConfig {
  token: string;
  humanToken?: string;
  mcpUrl: string;
  apiBaseUrl: string;
  apiMode: "central" | "region";
  timeoutMs: number;
  defaultOrganizationId?: string;
  defaultRepositoryId?: string;
}

function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new CodeupError("VALIDATION", `${name} 必须是正整数`);
  }
  return parsed;
}

function httpsUrl(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new CodeupError("VALIDATION", `${name} 必须是有效 URL`, undefined, { cause: error });
  }
  if (url.protocol !== "https:") {
    throw new CodeupError("VALIDATION", `${name} 必须使用 https`);
  }
  return url.toString();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CodeupConfig {
  const token = env.YUNXIAO_ACCESS_TOKEN ?? env.ALIBABA_CLOUD_YUNXIAO_ACCESS_TOKEN;
  if (!token) {
    throw new CodeupError(
      "VALIDATION",
      "缺少 YUNXIAO_ACCESS_TOKEN",
    );
  }

  const apiMode = env.CODEUP_API_MODE ?? "central";
  if (apiMode !== "central" && apiMode !== "region") {
    throw new CodeupError("VALIDATION", "CODEUP_API_MODE 只能是 central 或 region");
  }
  const defaultOrganizationId =
    env.YUNXIAO_ORGANIZATION_ID ??
    env.ALIBABA_CLOUD_YUNXIAO_ORGANIZATION_ID ??
    env.CODEUP_ORGANIZATION_ID;
  const mcpUrl =
    env.CODEUP_MCP_URL ??
    "https://openapi-rdc.aliyuncs.com/ai/mcp?toolsets=organization-management,code-management";
  const apiBaseUrl = env.CODEUP_API_BASE_URL ?? "https://openapi-rdc.aliyuncs.com";

  return {
    token,
    ...(env.ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN
      ? { humanToken: env.ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN }
      : {}),
    mcpUrl: httpsUrl(mcpUrl, "CODEUP_MCP_URL"),
    apiBaseUrl: httpsUrl(apiBaseUrl, "CODEUP_API_BASE_URL"),
    apiMode,
    timeoutMs: positiveInteger(env.CODEUP_TIMEOUT_MS, 30_000, "CODEUP_TIMEOUT_MS"),
    ...(defaultOrganizationId ? { defaultOrganizationId } : {}),
    ...(env.CODEUP_REPOSITORY_ID ? { defaultRepositoryId: env.CODEUP_REPOSITORY_ID } : {}),
  };
}
