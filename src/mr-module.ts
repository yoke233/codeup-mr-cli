import { CodeupError, classifyExternalError } from "./errors.js";
import { unwrapMcpResult } from "./mcp-adapter.js";
import type {
  JsonObject,
  McpPort,
  MergeMethod,
  MrRef,
  OpenApiPort,
  ReviewAction,
} from "./types.js";

export interface CreateMrInput {
  organizationId: string;
  repositoryId: string;
  title: string;
  sourceBranch: string;
  targetBranch: string;
  description?: string;
  reviewerUserIds?: string[];
  workItemIds?: string;
  triggerAIReviewRun?: boolean;
}

export interface ListMrInput {
  organizationId: string;
  repositoryId?: string;
  state?: "opened" | "merged" | "closed";
  search?: string;
  page?: number;
  perPage?: number;
}

export interface CommentMrInput extends MrRef {
  content: string;
  patchsetId?: string;
}

export interface ReviewMrInput extends MrRef {
  action: ReviewAction;
  comment?: string;
}

export interface MergeMrInput extends MrRef {
  method: MergeMethod;
  message?: string;
  removeSourceBranch?: boolean;
  confirmed: boolean;
}

interface PatchsetCandidate {
  id: string;
  order: number;
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function currentOrganizationId(value: unknown): string | undefined {
  const root = unwrapMcpResult(value);
  const candidates = [
    root,
    isRecord(root) ? root.data : undefined,
    isRecord(root) ? root.result : undefined,
  ];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    const id = candidate.lastOrganization ?? candidate.organizationId ?? candidate.id;
    if (typeof id === "string" && id.trim()) return id;
  }
  return undefined;
}

function patchsetArray(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return undefined;
  for (const key of ["items", "result", "data", "patchSets", "patchsets"]) {
    if (Array.isArray(value[key])) return value[key];
  }
  return undefined;
}

export function latestPatchsetId(value: unknown): string | undefined {
  const items = patchsetArray(unwrapMcpResult(value));
  if (!items) return undefined;
  const candidates: PatchsetCandidate[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const id = item.patchSetBizId ?? item.patchsetBizId ?? item.patchset_biz_id ?? item.bizId;
    const rawOrder = item.patchSetNo ?? item.versionNo ?? item.revision;
    const order = typeof rawOrder === "number" ? rawOrder : Number(rawOrder);
    if (typeof id === "string" && id && Number.isFinite(order)) candidates.push({ id, order });
  }
  candidates.sort((a, b) => a.order - b.order);
  return candidates.at(-1)?.id;
}

function ensureActive(status: string | undefined, operation: string): void {
  if (!status || !["UNDER_DEV", "UNDER_REVIEW", "TO_BE_MERGED"].includes(status)) {
    throw new CodeupError(
      "CONFLICT",
      `${operation} 被拒绝：MR 当前状态为 ${status ?? "UNKNOWN"}`,
    );
  }
}

export class CodeupMrModule {
  constructor(
    private readonly mcp: McpPort,
    private readonly openApi: OpenApiPort,
  ) {}

  async currentOrganization(): Promise<unknown> {
    try {
      const result = await this.mcp.call("get_current_organization_info", {}, { write: false });
      return unwrapMcpResult(result);
    } catch (error) {
      throw classifyExternalError(error, "读取当前组织", false);
    }
  }

  async resolveCurrentOrganizationId(): Promise<string> {
    const organization = await this.currentOrganization();
    const id = currentOrganizationId(organization);
    if (!id) {
      throw new CodeupError(
        "VALIDATION",
        "云效未返回当前组织 ID；请使用 --organization 或 YUNXIAO_ORGANIZATION_ID",
        organization,
      );
    }
    return id;
  }

  async listOrganizations(): Promise<unknown> {
    try {
      const result = await this.mcp.call("get_user_organizations", {}, { write: false });
      return unwrapMcpResult(result);
    } catch (error) {
      throw classifyExternalError(error, "列出组织", false);
    }
  }

  async create(input: CreateMrInput): Promise<unknown> {
    try {
      const result = await this.mcp.call(
        "create_change_request",
        {
          organizationId: input.organizationId,
          repositoryId: input.repositoryId,
          title: input.title,
          sourceBranch: input.sourceBranch,
          targetBranch: input.targetBranch,
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.reviewerUserIds === undefined ? {} : { reviewerUserIds: input.reviewerUserIds }),
          ...(input.workItemIds === undefined ? {} : { workItemIds: input.workItemIds }),
          ...(input.triggerAIReviewRun === undefined
            ? {}
            : { triggerAIReviewRun: input.triggerAIReviewRun }),
        },
        { write: true },
      );
      return unwrapMcpResult(result);
    } catch (error) {
      throw classifyExternalError(error, "创建 MR", true);
    }
  }

  async list(input: ListMrInput): Promise<unknown> {
    try {
      const result = await this.mcp.call(
        "list_change_requests",
        {
          organizationId: input.organizationId,
          ...(input.repositoryId === undefined ? {} : { projectIds: input.repositoryId }),
          ...(input.state === undefined ? {} : { state: input.state }),
          ...(input.search === undefined ? {} : { search: input.search }),
          ...(input.page === undefined ? {} : { page: input.page }),
          ...(input.perPage === undefined ? {} : { perPage: input.perPage }),
        },
        { write: false },
      );
      return unwrapMcpResult(result);
    } catch (error) {
      throw classifyExternalError(error, "列出 MR", false);
    }
  }

  async show(ref: MrRef): Promise<unknown> {
    try {
      const result = await this.mcp.call(
        "get_change_request",
        {
          organizationId: ref.organizationId,
          repositoryId: ref.repositoryId,
          localId: ref.localId,
        },
        { write: false },
      );
      return unwrapMcpResult(result);
    } catch (error) {
      throw classifyExternalError(error, "读取 MR", false);
    }
  }

  async comment(input: CommentMrInput): Promise<unknown> {
    let patchsetId = input.patchsetId;
    if (!patchsetId) {
      const patchsets = await this.mcp.call(
        "list_change_request_patch_sets",
        {
          organizationId: input.organizationId,
          repositoryId: input.repositoryId,
          localId: input.localId,
        },
        { write: false },
      );
      patchsetId = latestPatchsetId(patchsets);
    }
    if (!patchsetId) {
      throw new CodeupError(
        "VALIDATION",
        "无法从 MR 推断最新 patchset；请显式传入 --patchset-id",
      );
    }

    try {
      const result = await this.mcp.call(
        "create_change_request_comment",
        {
          organizationId: input.organizationId,
          repositoryId: input.repositoryId,
          localId: input.localId,
          content: input.content,
          patchset_biz_id: patchsetId,
          comment_type: "GLOBAL_COMMENT",
        },
        { write: true },
      );
      return unwrapMcpResult(result);
    } catch (error) {
      throw classifyExternalError(error, "评论 MR", true);
    }
  }

  async review(input: ReviewMrInput): Promise<unknown> {
    const snapshot = await this.openApi.getChangeRequest(
      input.organizationId,
      input.repositoryId,
      input.localId,
    );
    ensureActive(snapshot.status, "Review");
    if (input.action === "comment" && !input.comment) {
      throw new CodeupError("VALIDATION", "comment Review 必须提供 --body 或 --body-file");
    }

    return this.openApi.reviewChangeRequest(
      input.organizationId,
      input.repositoryId,
      input.localId,
      {
        ...(input.comment === undefined ? {} : { comment: input.comment }),
        ...(input.action === "approve"
          ? { opinion: "PASS" as const }
          : input.action === "request-changes"
            ? { opinion: "NOT_PASS" as const }
            : {}),
      },
    );
  }

  async merge(input: MergeMrInput): Promise<unknown> {
    if (!input.confirmed) {
      throw new CodeupError("CONFIRMATION_REQUIRED", "合并必须由人显式确认");
    }

    const snapshot = await this.openApi.getChangeRequest(
      input.organizationId,
      input.repositoryId,
      input.localId,
    );
    ensureActive(snapshot.status, "Merge");

    if (snapshot.status !== "TO_BE_MERGED") {
      throw new CodeupError(
        "CONFLICT",
        `Merge 被拒绝：MR 状态必须明确为 TO_BE_MERGED，当前为 ${snapshot.status ?? "UNKNOWN"}`,
      );
    }
    if (snapshot.conflictCheckStatus !== "NO_CONFLICT") {
      throw new CodeupError(
        "CONFLICT",
        `Merge 被拒绝：冲突检查状态为 ${snapshot.conflictCheckStatus}`,
      );
    }
    if (snapshot.allRequirementsPass !== true) {
      throw new CodeupError("CONFLICT", "Merge 被拒绝：仓库合并条件未明确全部通过");
    }

    return this.openApi.mergeChangeRequest(
      input.organizationId,
      input.repositoryId,
      input.localId,
      {
        mergeType: input.method,
        ...(input.message === undefined ? {} : { mergeMessage: input.message }),
        ...(input.removeSourceBranch === undefined
          ? {}
          : { removeSourceBranch: input.removeSourceBranch }),
      },
    );
  }

  close(): Promise<void> {
    return this.mcp.close();
  }
}
