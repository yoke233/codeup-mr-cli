---
name: codeup-mr-cli
description: Safely inspect and manage Alibaba Cloud Yunxiao Codeup merge requests with the codeup-mr-cli npm package. Use when the user mentions Codeup, 云效, Yunxiao, MR, 合并请求, creating or listing MRs, showing MR details, posting MR comments, reviewing an MR, merging an MR, or running codeup-mr-cli through npx.
---

# Codeup MR CLI

Use `codeup-mr-cli` for Codeup MR operations. Prefer a read-first workflow and keep irreversible approval and merge actions under direct human control.

## Prepare

Require Node.js 22 or later. Run the published package without installing it:

```powershell
npx -y codeup-mr-cli@latest --help
```

Require these environment variables for normal MCP-backed operations:

```powershell
$env:YUNXIAO_ACCESS_TOKEN = '<PAT>'
$env:YUNXIAO_ORGANIZATION_ID = '<organization-id>' # optional
$env:CODEUP_REPOSITORY_ID = '<repository-id-or-path>' # optional
```

```sh
export YUNXIAO_ACCESS_TOKEN='<PAT>'
export YUNXIAO_ORGANIZATION_ID='<organization-id>' # optional
export CODEUP_REPOSITORY_ID='<repository-id-or-path>' # optional
```

Never print, log, or repeat token values.

Treat `YUNXIAO_ORGANIZATION_ID` as optional. When no organization is supplied, let the CLI resolve the current organization through the read-only `organization-management` MCP toolset:

```powershell
npx -y codeup-mr-cli@latest organization current
npx -y codeup-mr-cli@latest organization list
```

```sh
npx -y codeup-mr-cli@latest organization current
npx -y codeup-mr-cli@latest organization list
```

If the current organization is not the intended target, select an item from `organization list` and pass its `id` through `--organization`. Never guess when several organizations are plausible.

## Inspect Before Writing

List or show the target MR before proposing a mutation:

```powershell
npx -y codeup-mr-cli@latest mr list --state opened
npx -y codeup-mr-cli@latest mr show --repo '<repo>' --mr '<local-id>'
```

Use `--organization '<id>'` to override automatic organization discovery and `--repo '<id-or-path>'` when no repository default is configured.
If the list is empty, report that result. If it contains multiple candidates, ask the user to select the MR before taking any further action.

## Create and Comment

Run a create or comment command only after the user has explicitly authorized that exact write:

```powershell
npx -y codeup-mr-cli@latest mr create --repo '<repo>' --source '<branch>' --target '<branch>' --title '<title>'
npx -y codeup-mr-cli@latest mr comment --repo '<repo>' --mr '<local-id>' --body '<comment>'
```

Use `--body-file '<path>'` instead of `--body` for multiline content. Never automatically retry a write.

If the CLI returns `EXTERNAL_OUTCOME_UNKNOWN`, stop. Re-run `mr show` and reconcile remote state before considering any new write.

## Keep Review and Merge Human-Only

Do not execute `mr review` or `mr merge` as an Agent. Do not request, read, set, or inject `ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN`.

After inspecting the MR, give the human the exact command to run in their own interactive terminal:

```powershell
$env:ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN = '<human-only-PAT>'
npx -y codeup-mr-cli@latest mr review --repo '<repo>' --mr '<local-id>' --action approve
```

```sh
export ALIBABA_CLOUD_YUNXIAO_HUMAN_ACCESS_TOKEN='<human-only-PAT>'
npx -y codeup-mr-cli@latest mr review --repo '<repo>' --mr '<local-id>' --action approve
```

Give review and merge as separate human steps. Before giving the merge command, require the human to verify the post-review MR state, required checks, branch protection, and intended merge method. Then provide:

```powershell
npx -y codeup-mr-cli@latest mr merge --repo '<repo>' --mr '<local-id>' --method squash
```

```sh
npx -y codeup-mr-cli@latest mr merge --repo '<repo>' --mr '<local-id>' --method squash
```

Explain that each command will re-read the MR and ask for interactive confirmation.

## Region Endpoints

For a Yunxiao Region site, require the user-provided organization endpoint and set:

```powershell
$env:CODEUP_API_MODE = 'region'
$env:CODEUP_API_BASE_URL = 'https://<organization-domain>'
$env:CODEUP_MCP_URL = 'https://<organization-domain>/ai/mcp?toolsets=organization-management,code-management'
```

```sh
export CODEUP_API_MODE='region'
export CODEUP_API_BASE_URL='https://<organization-domain>'
export CODEUP_MCP_URL='https://<organization-domain>/ai/mcp?toolsets=organization-management,code-management'
```
