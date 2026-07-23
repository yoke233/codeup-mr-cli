export type CodeupErrorCode =
  | "VALIDATION"
  | "AUTH"
  | "NOT_FOUND"
  | "CONFLICT"
  | "EXTERNAL_UNAVAILABLE"
  | "EXTERNAL_OUTCOME_UNKNOWN"
  | "CONFIRMATION_REQUIRED";

const exitCodes: Record<CodeupErrorCode, number> = {
  VALIDATION: 2,
  AUTH: 3,
  NOT_FOUND: 4,
  CONFLICT: 5,
  EXTERNAL_UNAVAILABLE: 6,
  EXTERNAL_OUTCOME_UNKNOWN: 7,
  CONFIRMATION_REQUIRED: 8,
};

export class CodeupError extends Error {
  readonly exitCode: number;

  constructor(
    readonly code: CodeupErrorCode,
    message: string,
    readonly details?: unknown,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CodeupError";
    this.exitCode = exitCodes[code];
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function classifyExternalError(error: unknown, operation: string, write: boolean): CodeupError {
  if (error instanceof CodeupError) return error;

  const message = errorMessage(error);
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|access.?denied|token/i.test(message)) {
    return new CodeupError("AUTH", `${operation} 鉴权失败`, undefined, { cause: error });
  }

  if (/\b404\b|not.?found/i.test(message)) {
    return new CodeupError("NOT_FOUND", `${operation} 的目标不存在`, undefined, { cause: error });
  }

  if (
    write &&
    (/timeout|timed out|abort|socket|network|fetch failed|connection/i.test(message) ||
      /\b(408|429|5\d\d)\b/.test(message))
  ) {
    return new CodeupError(
      "EXTERNAL_OUTCOME_UNKNOWN",
      `${operation} 的外部结果未知；请先执行 mr show 对账，不要直接重试`,
      undefined,
      { cause: error },
    );
  }

  return new CodeupError("EXTERNAL_UNAVAILABLE", `${operation} 调用失败: ${message}`, undefined, {
    cause: error,
  });
}
