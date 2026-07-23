import { CodeupError, errorMessage } from "./errors.js";
import type {
  ChangeRequestSnapshot,
  MergeRequest,
  OpenApiPort,
  ReviewRequest,
} from "./types.js";

type Fetch = typeof fetch;

export interface CodeupOpenApiOptions {
  baseUrl: string;
  token: string;
  humanToken?: string;
  mode: "central" | "region";
  timeoutMs: number;
  fetch?: Fetch;
}

function encodePathSegment(value: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(value));
  } catch {
    return encodeURIComponent(value);
  }
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class CodeupOpenApiAdapter implements OpenApiPort {
  private readonly fetchImpl: Fetch;

  constructor(private readonly options: CodeupOpenApiOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  private changeRequestPath(organizationId: string, repositoryId: string, localId: string): string {
    const repository = encodePathSegment(repositoryId);
    const mr = encodePathSegment(localId);
    if (this.options.mode === "region") {
      return `/oapi/v1/codeup/repositories/${repository}/changeRequests/${mr}`;
    }
    return `/oapi/v1/codeup/organizations/${encodePathSegment(organizationId)}/repositories/${repository}/changeRequests/${mr}`;
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    operation: string,
    body?: unknown,
  ): Promise<unknown> {
    const url = new URL(path, this.options.baseUrl);
    const write = method !== "GET";
    const requestToken = write ? this.options.humanToken : this.options.token;
    if (!requestToken) {
      throw new CodeupError(
        "AUTH",
        "Review/Merge 需要独立的 ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN",
      );
    }
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          "x-yunxiao-token": requestToken,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      throw new CodeupError(
        write ? "EXTERNAL_OUTCOME_UNKNOWN" : "EXTERNAL_UNAVAILABLE",
        write
          ? `${operation} 的外部结果未知；请先执行 mr show 对账，不要直接重试`
          : `${operation} 调用失败: ${errorMessage(error)}`,
        undefined,
        { cause: error },
      );
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      throw new CodeupError(
        write ? "EXTERNAL_OUTCOME_UNKNOWN" : "EXTERNAL_UNAVAILABLE",
        write
          ? `${operation} 已收到响应但结果无法确认；请先执行 mr show 对账，不要直接重试`
          : `${operation} 响应读取失败: ${errorMessage(error)}`,
        undefined,
        { cause: error },
      );
    }
    let payload: unknown = text;
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        // Keep non-JSON provider errors available for diagnostics.
      }
    }

    if (!response.ok) {
      const detail = isJsonRecord(payload) ? payload : { body: payload };
      if (response.status === 401 || response.status === 403) {
        throw new CodeupError("AUTH", `${operation} 鉴权失败`, detail);
      }
      if (response.status === 404) {
        throw new CodeupError("NOT_FOUND", `${operation} 的目标不存在`, detail);
      }
      if (response.status === 409 || response.status === 412) {
        throw new CodeupError("CONFLICT", `${operation} 与当前 MR 状态冲突`, detail);
      }
      if (
        write &&
        (response.status === 408 || response.status === 429 || response.status >= 500)
      ) {
        throw new CodeupError(
          "EXTERNAL_OUTCOME_UNKNOWN",
          `${operation} 的外部结果未知（HTTP ${response.status}）；请先执行 mr show 对账，不要直接重试`,
          detail,
        );
      }
      throw new CodeupError("EXTERNAL_UNAVAILABLE", `${operation} 失败（HTTP ${response.status}）`, detail);
    }

    return payload;
  }

  async getChangeRequest(
    organizationId: string,
    repositoryId: string,
    localId: string,
  ): Promise<ChangeRequestSnapshot> {
    const payload = await this.request(
      "GET",
      this.changeRequestPath(organizationId, repositoryId, localId),
      "读取 MR",
    );
    if (!isJsonRecord(payload)) {
      throw new CodeupError("EXTERNAL_UNAVAILABLE", "读取 MR 返回了无法识别的响应", payload);
    }
    const statuses = ["UNDER_DEV", "UNDER_REVIEW", "TO_BE_MERGED", "CLOSED", "MERGED"];
    if (payload.status !== undefined && !statuses.includes(String(payload.status))) {
      throw new CodeupError("EXTERNAL_UNAVAILABLE", "读取 MR 返回了未知 status", payload);
    }
    if (
      payload.allRequirementsPass !== undefined &&
      typeof payload.allRequirementsPass !== "boolean"
    ) {
      throw new CodeupError("EXTERNAL_UNAVAILABLE", "读取 MR 返回了无效 allRequirementsPass", payload);
    }
    return payload as ChangeRequestSnapshot;
  }

  async reviewChangeRequest(
    organizationId: string,
    repositoryId: string,
    localId: string,
    request: ReviewRequest,
  ): Promise<unknown> {
    const payload = await this.request(
      "POST",
      `${this.changeRequestPath(organizationId, repositoryId, localId)}/review`,
      "提交 Review",
      {
        ...(request.comment === undefined ? {} : { reviewComment: request.comment }),
        ...(request.opinion === undefined ? {} : { reviewOpinion: request.opinion }),
      },
    );
    if (isJsonRecord(payload) && payload.result === false) {
      throw new CodeupError("EXTERNAL_UNAVAILABLE", "Review 未被 Codeup 确认成功", payload);
    }
    if (!isJsonRecord(payload) || payload.result !== true) {
      throw new CodeupError(
        "EXTERNAL_OUTCOME_UNKNOWN",
        "Review 的外部结果未知；请先执行 mr show 对账，不要直接重试",
        payload,
      );
    }
    return payload;
  }

  async mergeChangeRequest(
    organizationId: string,
    repositoryId: string,
    localId: string,
    request: MergeRequest,
  ): Promise<unknown> {
    const payload = await this.request(
      "POST",
      `${this.changeRequestPath(organizationId, repositoryId, localId)}/merge`,
      "合并 MR",
      request,
    );
    if (isJsonRecord(payload) && payload.result === false) {
      throw new CodeupError("EXTERNAL_UNAVAILABLE", "Merge 未被 Codeup 确认成功", payload);
    }
    if (
      !isJsonRecord(payload) ||
      (payload.status !== "MERGED" &&
        !(typeof payload.mergedRevision === "string" && payload.mergedRevision.length > 0))
    ) {
      throw new CodeupError(
        "EXTERNAL_OUTCOME_UNKNOWN",
        "Merge 的外部结果未知；请先执行 mr show 对账，不要直接重试",
        payload,
      );
    }
    return payload;
  }
}
