import { readFile } from "node:fs/promises";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { CodeupError } from "./errors.js";
import type { CodeupConfig } from "./config.js";
import type { CodeupMrModule } from "./mr-module.js";
import type { MergeMethod, ReviewAction } from "./types.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  isInteractive: boolean;
  confirm(question: string): Promise<boolean>;
}

function isHelpRequest(argv: string[]): boolean {
  return (
    argv.length === 0 ||
    (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) ||
    (argv.length === 3 &&
      (argv[0] === "mr" || argv[0] === "organization") &&
      (argv[2] === "--help" || argv[2] === "-h"))
  );
}

const usage = `用法:
  codeup mr create  --organization <id> --repo <id|path> --source <branch> --target <branch> --title <text>
  codeup mr list    --organization <id> [--repo <id|path>] [--state opened|merged|closed]
  codeup mr show    --organization <id> --repo <id|path> --mr <local-id>
  codeup mr comment --organization <id> --repo <id|path> --mr <local-id> --body <text>
  codeup mr review  --organization <id> --repo <id|path> --mr <local-id> --action comment|approve|request-changes
  codeup mr merge   --organization <id> --repo <id|path> --mr <local-id> [--method squash]
  codeup organization current
  codeup organization list

环境变量:
  YUNXIAO_ACCESS_TOKEN  必填（云效官方 MCP 变量名）
  ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN  Review/Merge 专用人工令牌
  YUNXIAO_ORGANIZATION_ID  可选默认组织；未设置时通过 organization-management 自动获取
  CODEUP_REPOSITORY_ID  可作为默认仓库
  CODEUP_MCP_URL / CODEUP_API_BASE_URL / CODEUP_API_MODE
`;

type Values = Record<string, string | boolean | undefined>;

function parse(commandArgs: string[], options: ParseArgsOptionsConfig): Values {
  try {
    return parseArgs({ args: commandArgs, options, strict: true, allowPositionals: false })
      .values as Values;
  } catch (error) {
    throw new CodeupError(
      "VALIDATION",
      error instanceof Error ? error.message : "命令参数无效",
      undefined,
      { cause: error },
    );
  }
}

function requireText(value: string | undefined, flag: string): string {
  if (!value?.trim()) throw new CodeupError("VALIDATION", `缺少 ${flag}`);
  return value;
}

function positiveInteger(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new CodeupError("VALIDATION", `${flag} 必须是正整数`);
  }
  return parsed;
}

async function organizationId(
  values: Values,
  config: CodeupConfig,
  module: CodeupMrModule,
): Promise<string> {
  const configured = values.organization as string | undefined ?? config.defaultOrganizationId;
  return configured ? configured : module.resolveCurrentOrganizationId();
}

async function commonRef(values: Values, config: CodeupConfig, module: CodeupMrModule) {
  return {
    organizationId: await organizationId(values, config, module),
    repositoryId: requireText(
      values.repo as string | undefined ?? config.defaultRepositoryId,
      "--repo",
    ),
    localId: requireText(values.mr as string | undefined, "--mr"),
  };
}

async function body(values: Values): Promise<string | undefined> {
  const inline = values.body as string | undefined;
  const file = values["body-file"] as string | undefined;
  if (inline !== undefined && file !== undefined) {
    throw new CodeupError("VALIDATION", "--body 与 --body-file 不能同时使用");
  }
  if (file !== undefined) {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      throw new CodeupError(
        "VALIDATION",
        `无法读取 --body-file: ${error instanceof Error ? error.message : String(error)}`,
        undefined,
        { cause: error },
      );
    }
  }
  return inline;
}

function commonOptions(): ParseArgsOptionsConfig {
  return {
    organization: { type: "string" },
    repo: { type: "string" },
    json: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  };
}

function render(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

export async function runCli(
  argv: string[],
  module: CodeupMrModule,
  config: CodeupConfig,
  io: CliIo,
): Promise<number> {
  if (isHelpRequest(argv)) {
    io.stdout(usage);
    return 0;
  }
  if (argv[0] === "organization") {
    if (argv.length !== 2) {
      throw new CodeupError("VALIDATION", "必须指定 codeup organization current|list");
    }
    const result =
      argv[1] === "current"
        ? await module.currentOrganization()
        : argv[1] === "list"
          ? await module.listOrganizations()
          : undefined;
    if (result === undefined) {
      throw new CodeupError("VALIDATION", `未知的 organization 命令: ${argv[1]}`);
    }
    io.stdout(`${render(result)}\n`);
    return 0;
  }
  if (argv[0] !== "mr" || !argv[1]) {
    throw new CodeupError("VALIDATION", "必须指定 codeup mr <command> 或 codeup organization <command>");
  }

  const command = argv[1];
  const args = argv.slice(2);
  let result: unknown;

  switch (command) {
    case "create": {
      const values = parse(args, {
        ...commonOptions(),
        source: { type: "string" },
        target: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        reviewers: { type: "string" },
        "work-items": { type: "string" },
        "ai-review": { type: "boolean", default: false },
      });
      result = await module.create({
        organizationId: await organizationId(values, config, module),
        repositoryId: requireText(
          values.repo as string | undefined ?? config.defaultRepositoryId,
          "--repo",
        ),
        sourceBranch: requireText(values.source as string | undefined, "--source"),
        targetBranch: requireText(values.target as string | undefined, "--target"),
        title: requireText(values.title as string | undefined, "--title"),
        ...(typeof values.description === "string" ? { description: values.description } : {}),
        ...(typeof values.reviewers === "string"
          ? { reviewerUserIds: values.reviewers.split(",").map((item) => item.trim()).filter(Boolean) }
          : {}),
        ...(typeof values["work-items"] === "string"
          ? { workItemIds: values["work-items"] }
          : {}),
        ...(values["ai-review"] === true ? { triggerAIReviewRun: true } : {}),
      });
      break;
    }
    case "list": {
      const values = parse(args, {
        ...commonOptions(),
        state: { type: "string" },
        search: { type: "string" },
        page: { type: "string" },
        "per-page": { type: "string" },
      });
      const state = values.state as string | undefined;
      if (state !== undefined && !["opened", "merged", "closed"].includes(state)) {
        throw new CodeupError("VALIDATION", "--state 只能是 opened、merged 或 closed");
      }
      const page = positiveInteger(values.page as string | undefined, "--page");
      const perPage = positiveInteger(values["per-page"] as string | undefined, "--per-page");
      result = await module.list({
        organizationId: await organizationId(values, config, module),
        ...(typeof values.repo === "string"
          ? { repositoryId: values.repo }
          : config.defaultRepositoryId
            ? { repositoryId: config.defaultRepositoryId }
            : {}),
        ...(state === undefined ? {} : { state: state as "opened" | "merged" | "closed" }),
        ...(typeof values.search === "string" ? { search: values.search } : {}),
        ...(page === undefined ? {} : { page }),
        ...(perPage === undefined ? {} : { perPage }),
      });
      break;
    }
    case "show": {
      const values = parse(args, { ...commonOptions(), mr: { type: "string" } });
      result = await module.show(await commonRef(values, config, module));
      break;
    }
    case "comment": {
      const values = parse(args, {
        ...commonOptions(),
        mr: { type: "string" },
        body: { type: "string" },
        "body-file": { type: "string" },
        "patchset-id": { type: "string" },
      });
      result = await module.comment({
        ...(await commonRef(values, config, module)),
        content: requireText(await body(values), "--body 或 --body-file"),
        ...(typeof values["patchset-id"] === "string"
          ? { patchsetId: values["patchset-id"] }
          : {}),
      });
      break;
    }
    case "review": {
      const values = parse(args, {
        ...commonOptions(),
        mr: { type: "string" },
        action: { type: "string" },
        body: { type: "string" },
        "body-file": { type: "string" },
      });
      const action = values.action as string | undefined;
      if (!action || !["comment", "approve", "request-changes"].includes(action)) {
        throw new CodeupError(
          "VALIDATION",
          "--action 只能是 comment、approve 或 request-changes",
        );
      }
      const comment = await body(values);
      if (!io.isInteractive) {
        throw new CodeupError("CONFIRMATION_REQUIRED", "Review 只能在交互式人工终端执行");
      }
      const confirmed = await io.confirm(`确认以人工身份提交 ${action} Review？[y/N] `);
      if (!confirmed) throw new CodeupError("CONFIRMATION_REQUIRED", "用户取消 Review");
      result = await module.review({
        ...(await commonRef(values, config, module)),
        action: action as ReviewAction,
        ...(comment === undefined ? {} : { comment }),
      });
      break;
    }
    case "merge": {
      const values = parse(args, {
        ...commonOptions(),
        mr: { type: "string" },
        method: { type: "string", default: "squash" },
        message: { type: "string" },
        "remove-source-branch": { type: "boolean", default: false },
      });
      const method = values.method as string;
      if (!["ff-only", "no-fast-forward", "squash", "rebase"].includes(method)) {
        throw new CodeupError("VALIDATION", "--method 是无效的合并策略");
      }
      if (!io.isInteractive) {
        throw new CodeupError("CONFIRMATION_REQUIRED", "Merge 只能在交互式人工终端执行");
      }
      const confirmed = await io.confirm("这将合并 MR，确认继续？[y/N] ");
      if (!confirmed) throw new CodeupError("CONFIRMATION_REQUIRED", "用户取消合并");
      result = await module.merge({
        ...(await commonRef(values, config, module)),
        method: method as MergeMethod,
        confirmed: true,
        ...(typeof values.message === "string" ? { message: values.message } : {}),
        ...(values["remove-source-branch"] === true ? { removeSourceBranch: true } : {}),
      });
      break;
    }
    default:
      throw new CodeupError("VALIDATION", `未知的 mr 命令: ${command}`);
  }

  io.stdout(`${render(result)}\n`);
  return 0;
}

export { usage };
