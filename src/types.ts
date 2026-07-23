export type JsonObject = Record<string, unknown>;

export type ReviewAction = "comment" | "approve" | "request-changes";
export type MergeMethod = "ff-only" | "no-fast-forward" | "squash" | "rebase";
export type ChangeRequestStatus =
  | "UNDER_DEV"
  | "UNDER_REVIEW"
  | "TO_BE_MERGED"
  | "CLOSED"
  | "MERGED";

export interface ChangeRequestSnapshot extends JsonObject {
  status?: ChangeRequestStatus;
  sourceBranch?: string;
  targetBranch?: string;
  mergedRevision?: string;
  allRequirementsPass?: boolean;
  conflictCheckStatus?: "CHECKING" | "HAS_CONFLICT" | "NO_CONFLICT" | "FAILED";
}

export interface McpCallOptions {
  write: boolean;
}

export interface McpPort {
  call(tool: string, args: JsonObject, options: McpCallOptions): Promise<unknown>;
  close(): Promise<void>;
}

export interface ReviewRequest {
  comment?: string;
  opinion?: "PASS" | "NOT_PASS";
}

export interface MergeRequest {
  mergeType: MergeMethod;
  mergeMessage?: string;
  removeSourceBranch?: boolean;
}

export interface OpenApiPort {
  getChangeRequest(organizationId: string, repositoryId: string, localId: string): Promise<ChangeRequestSnapshot>;
  reviewChangeRequest(
    organizationId: string,
    repositoryId: string,
    localId: string,
    request: ReviewRequest,
  ): Promise<unknown>;
  mergeChangeRequest(
    organizationId: string,
    repositoryId: string,
    localId: string,
    request: MergeRequest,
  ): Promise<unknown>;
}

export interface MrRef {
  organizationId: string;
  repositoryId: string;
  localId: string;
}
