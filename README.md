# Codeup MR CLI

用于安全管理阿里云云效 Codeup 合并请求的命令行工具。

| 命令 | 实现通道 |
| --- | --- |
| `mr create` | Yunxiao MCP |
| `mr list` | Yunxiao MCP |
| `mr show` | Yunxiao MCP |
| `mr comment` | Yunxiao MCP |
| `mr review` | Codeup OpenAPI |
| `mr merge` | Codeup OpenAPI |

所有写操作均不自动重试。`review`、`merge` 会在写入前重新读取 MR，并且只能由人在交互式终端确认执行。

## 快速开始

无需安装，直接通过 npx 运行：

```powershell
npx -y codeup-mr-cli@latest mr list --state opened
```

也可以全局安装，并使用较短的 `codeup` 命令：

```powershell
npm install --global codeup-mr-cli
codeup mr list --state opened
```

要求 Node.js 22 或更高版本。

## 配置

```powershell
$env:YUNXIAO_ACCESS_TOKEN = '<PAT>'
$env:YUNXIAO_ORGANIZATION_ID = '<organization-id>' # 可选
$env:CODEUP_REPOSITORY_ID = '<repository-id-or-path>' # 可选默认值
```

```sh
export YUNXIAO_ACCESS_TOKEN='<PAT>'
export YUNXIAO_ORGANIZATION_ID='<organization-id>' # optional
export CODEUP_REPOSITORY_ID='<repository-id-or-path>' # 可选默认值
```

`YUNXIAO_ACCESS_TOKEN` 是云效官方 MCP Server 使用的变量名。`YUNXIAO_ORGANIZATION_ID` 是可选默认值；未设置 `--organization` 和该变量时，CLI 会通过 `organization-management` 的 `get_current_organization_info` 自动取得当前组织。旧的 `ALIBABA_CLOUD_YUNXIAO_*` 名称仅保留兼容，不再推荐。

`review` 和 `merge` 还要求独立的人工 PAT。不要把这个令牌注入 Agent、CI 或其他自动化环境：

```powershell
$env:ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN = '<human-only-PAT>'
```

```sh
export ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN='<human-only-PAT>'
```

中心站为默认模式。Region 站另外设置：

```powershell
$env:CODEUP_API_MODE = 'region'
$env:CODEUP_API_BASE_URL = 'https://<组织专属域名>'
$env:CODEUP_MCP_URL = 'https://<组织专属域名>/ai/mcp?toolsets=organization-management,code-management'
```

```sh
export CODEUP_API_MODE='region'
export CODEUP_API_BASE_URL='https://<组织专属域名>'
export CODEUP_MCP_URL='https://<组织专属域名>/ai/mcp?toolsets=organization-management,code-management'
```

## 命令

```powershell
npx -y codeup-mr-cli@latest organization current
npx -y codeup-mr-cli@latest organization list
npx -y codeup-mr-cli@latest mr list --state opened
npx -y codeup-mr-cli@latest mr show --mr 42
npx -y codeup-mr-cli@latest mr create --source feature/x --target main --title 'feat: x'
npx -y codeup-mr-cli@latest mr comment --mr 42 --body '请补充测试'
npx -y codeup-mr-cli@latest mr review --mr 42 --action approve --body '验证通过'
npx -y codeup-mr-cli@latest mr merge --mr 42 --method squash --remove-source-branch
```

如果 comment 无法自动识别最新 patchset，可显式传入：

```powershell
npx -y codeup-mr-cli@latest mr comment --mr 42 --patchset-id '<patchset-biz-id>' --body '评论内容'
```

写请求超时或连接中断时，CLI 返回 `EXTERNAL_OUTCOME_UNKNOWN`。此时先执行 `mr show` 对账，不要直接重试相同写操作。

## Codex Skill

仓库内置技能位于 [`skills/codeup-mr-cli`](./skills/codeup-mr-cli)。安装后即可通过 `$codeup-mr-cli` 引导 Agent 正确、安全地使用本工具。

使用 [skills.sh](https://skills.sh/) 的 CLI 安装到当前项目：

```powershell
npx -y skills add yoke233/codeup-mr-cli --skill codeup-mr-cli
```

```sh
npx -y skills add yoke233/codeup-mr-cli --skill codeup-mr-cli
```

安装到用户级 Codex：

```powershell
npx -y skills add yoke233/codeup-mr-cli --skill codeup-mr-cli --agent codex --global --yes
```

```sh
npx -y skills add yoke233/codeup-mr-cli --skill codeup-mr-cli --agent codex --global --yes
```
