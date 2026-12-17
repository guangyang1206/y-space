# Contributing

Welcome — and thanks for taking the time to look at the code.

This is a static personal portal: vanilla HTML / CSS / JS, **no build step**.
The only "tooling" lives in `node_modules` for local lint and is never shipped
to production.

## Branch workflow / 分支协作

采用轻量的 `master` + 短期分支模式，不维护长期 `develop` 或平行的部署源码分支。
`master` 是唯一集成主分支，应始终可发布；线上版本是其中一次经过验证并明确授权发布的提交，不必始终等于最新提交。

Use a lightweight `master` + short-lived branches workflow, without a permanent
`develop` or separate deployment-source branch. `master` is the integration and
release source; production tracks an explicitly approved, verified commit from it.

```text
latest master -> short-lived branch -> PR + review + checks -> master
                                                               |
                                                    explicit release approval
                                                               |
                                                   verified production release
```

### Start and update work / 开始与同步

- 先检查工作区；有未提交改动时先保全，不自动覆盖、清理或暂存用户的其他改动。
- 从最新 `master` 创建分支：`feat/<topic>`、`fix/<topic>`、`docs/<topic>`、`chore/<topic>`；一分支一项独立改动。
- 紧急修复可用 `hotfix/<topic>`，仍需检查、PR 和合并后发布，不先发布分支再补合并。
- 不直接在 `master` 开发或推送业务改动；不改写共享分支历史，不强推。需要同步主分支时，在工作区干净的前提下将最新 `origin/master` 合入工作分支。

Keep unrelated work safe. Create one focused branch from current `master` for each
change, including hotfixes. Do not develop directly on `master` or force-push shared
history. Update a shared work branch by merging `origin/master` after checking the
worktree; do not overwrite or automatically stash someone else's changes.

From the repository root, with a clean worktree:

```bash
git status --short --branch
git switch master
git pull --ff-only origin master
# Example: choose a fresh, task-specific branch name.
git switch -c fix/resume-copy
```

### Review and merge / 审查与合并

1. 提交 PR 到 `master`，说明改动目的、文件范围、中英文影响、检查结果和发布/回退注意事项。
2. 合并前必须运行 `npm run lint`、`npm run check:refresh`、`npm run test:i18n`、`npm run test:release`、`git diff --check`；涉及交互时补测双语切换、移动布局、主题、键盘与减少动态模式。测试受阻须明确写出，不以静态检查代替交互验收。
3. 审查 `origin/master...HEAD` 差异；阻塞性问题先修复。AI review 可辅助，但由仓库维护者明确决定是否合并；有其他维护者时优先交叉审查。
4. 默认采用 squash merge，让一个聚焦 PR 对应一个主分支提交；确需保留多提交语义时使用 merge commit，并在 PR 说明理由。不通过直接推送绕过 PR。
5. 合并后拉取 `master`，核对最终 SHA。工作分支不再复用；需要清理分支时单独确认，未合并的实验分支不自动删除。

Open a PR targeting `master` with scope, bilingual impact, test evidence, and release
notes. Review the diff against the current base and fix blockers before merging.
The maintainer explicitly accepts the review; AI feedback is not an automatic
approval. Prefer squash merge for a focused change, or document why a merge commit
is needed. Verify the merged SHA on `master` and do not reuse completed work branches.
Branch deletion requires separate confirmation.

### Enforcement status / 自动化落地状态

本次新增 `.github/workflows/validate.yml`，对面向 `master` 的 PR、`master` push 及手动触发
运行 `Site and release safety` 检查：锁定依赖安装、网站/双语校验、发布故障回归、纯离线打包。
工作流只有仓库读取权限，不使用生产凭据、不自动部署。旧 `.gongfeng-ci.yml` 也已改为只检查。

**工作流存在不等于主分支已受保护。** 远端保护规则本次未核实或修改。维护者后续应把实际
成功运行的检查设为 required check，要求解决审查讨论并禁止主分支强推/删除；在此之前仍需
人工核查 PR 结果。不强制“另一个人的批准”，除非确有第二位维护者参与。

The `Validate` GitHub workflow runs the `Site and release safety` job on PRs targeting
`master`, pushes to `master`, and manual dispatches. It installs locked dependencies,
checks site/i18n content, exercises release failure paths, and builds a local package.
It has read-only repository permissions, no production credentials, and no deploy job.
The legacy Gongfeng configuration is validation-only too.

A workflow is not branch protection. Remote rules have not been inspected or changed
here. After the job has run successfully, the maintainer should require its actual
check context, resolved discussions, and protection from force-push/deletion. Until
then, explicitly inspect PR results. Require another person's approval only when
another maintainer is available. CI package verification also does not replace a
production release approval or post-release browser acceptance.

## Local setup

```bash
# Validation/release: Node.js 22.22.2+ (22.x); also supported: 24.15+ (24.x), 26.x.
# Python 3.10+; CI uses Python 3.12.
# Python is not required by the published static website.
npm ci --ignore-scripts --no-audit --no-fund
```

The root lockfile is tracked. Update it together with dependency changes; do not
replace `npm ci` with an unlocked install in CI or add a skip-check release flag.

### Dependency maintenance / 依赖维护

- 网站保持原生 HTML/CSS/JavaScript，无框架或打包步骤。根目录 npm 包用于检查和 Three.js vendor 来源；视频制作依赖独立保存在 `demos/model-router/`，两套锁文件分别审计。
- 检查工具采用精确稳定版本并提交锁文件。当前为 ESLint 10.17.0、直接声明的 `@eslint/js` 10.0.1、globals 17.15.0、HTMLHint 1.9.2、Stylelint 18.2.0、standard config 41.1.0。Node 要求以 `package.json` 为准；不自动升级本机或服务器运行环境。
- GitHub Actions 的 checkout 7.0.1 / setup-node 7.2.0 / setup-python 7.1.0 固定到经官方标签核实的完整 commit SHA。它们内部使用 Node 24，要求 runner 至少 2.327.1；这与项目检查所用 Node 22.22.2+ 是两套运行环境。工作流仍只读、仅校验，保留 `persist-credentials: false`，不开放不安全 PR checkout；实际托管运行结果需在推送后确认。
- HTMLHint 1.9.2 上游仍声明 glob `^13.0.6`。仅针对它临时 override 到 glob 14.0.9，以修复 glob/minimatch 公告链；不全局覆盖其他包。已核对 glob 14 迁移说明，实际使用的 `globSync`、`globStream`、`cwd`、`ignore`、`nodir` 保持可用。上游采用已修复版本后，应移除 override 并重新锁定、审计和回归，不能永久遗忘。
- `npm run test:toolchain` 已纳入 `npm run lint`，校验版本一致性、真实 HTML 扫描范围、带花括号目录的绝对 ignore、HTMLHint 正反例以及 ESLint/Stylelint 的错误阻断。测试直接从 HTMLHint 解析 glob，避免测到无关副本。
- Stylelint 18 移除的旧规则已删除。保留既有 `rgba`/`hsla` 书写习惯，以及 `.visually-hidden` 使用的 `clip` 兼容写法；仅对这些风格/兼容项设置例外，不关闭未知属性和无效值等检查。本轮不为迁移 lint 规则改动线上 CSS。
- Three.js 0.180.0 与 HyperFrames 0.10.30 暂不升级：2026-12-15 核对 stable latest 分别为 0.187.0 / 0.10.45。Three r187 不再提供本站使用的两个 `.min.js` 官方产物，需要一起迁移入口、vendor、完整性校验、发布白名单与缓存；HyperFrames 升级也需重新核对当前 CLI 路径/参数与实际渲染结果。分别需要真实 WebGL/降级验收与中英文视频渲染验证，不能以静态 lint 代替。FFmpeg/FFprobe npm 包保持当日 latest 5.3.0/3.1.0，包版本不代表内部二进制版本。此保留不是宣称旧版本仍获长期维护；在渲染验证可用后单独复核升级。

Keep the native static architecture. Root validation/vendor dependencies and the
isolated video toolchain have separate lockfiles and audits. Use exact stable
tooling versions, declare imported packages directly, and update the lockfile.
The Node engine range is authoritative; installation does not upgrade system runtimes.
Checkout 7.0.1, setup-node 7.2.0 and setup-python 7.1.0 are pinned to full commit
SHAs verified against official tags. Their internal Node 24 requires runner
2.327.1+, independently of the project's Node 22.22.2+ validation runtime. The
workflow remains read-only and validation-only; hosted execution must still be
confirmed after a push.

The temporary override is scoped to HTMLHint 1.9.2 only: glob 14.0.9 replaces its
vulnerable 13.x dependency. Review upstream and remove the override once HTMLHint
adopts a fixed version. `test:toolchain`, included in `lint`, checks actual file
coverage, sync/stream compatibility, absolute ignores in brace-containing paths,
and positive/negative linter fixtures. See the [glob migration notes](https://github.com/isaacs/node-glob/blob/v14.0.9/changelog.md),
[ESLint support policy](https://eslint.org/version-support/), and
[Stylelint 18 migration guide](https://stylelint.io/migration-guide/to-18/).

Stylelint retains the existing color-alias style and legacy screen-reader clipping
without rewriting production CSS. Other correctness checks stay enabled. Three.js
and HyperFrames remain pinned pending real WebGL/fallback and video-render
acceptance; static lint is not a substitute. As checked on 2026-12-15, Three r187
no longer ships the two official minified modules used here: upgrade its entry,
vendor verification, release allowlist and cache chain together. HyperFrames
0.10.45 also requires rechecking the current CLI entry, flags and actual rendering.
FFmpeg/FFprobe npm package versions are not binary-engine version numbers.
An audit with no known advisories is a point-in-time registry result, not a
guarantee of security or continued support.

That's it. Open any `.html` file with a static server — for example:

```bash
# Quick local preview
python3 -m http.server 8080
# then visit http://localhost:8080/
```

## Linters

Four linters cover the whole site. Run them all with:

```bash
npm run lint
```

| Script             | Tool        | What it checks                                       |
|--------------------|-------------|------------------------------------------------------|
| `npm run lint:json` | Node script | Validates every `.json` (catches broken i18n dicts)  |
| `npm run lint:html` | HTMLHint    | Required tags, alt text, attribute hygiene, IDs      |
| `npm run lint:css`  | Stylelint   | CSS syntax, unknown properties, duplicate rules      |
| `npm run lint:js`   | ESLint      | JS syntax, undeclared globals, unused code           |

Auto-fix what's auto-fixable (CSS + JS only):

```bash
npm run lint:fix
```

## Deployment and rollback / 发布与回退

**先合并，再发布；提交、推送、合并和上线是不同动作。** 合并不自动授权生产部署。
正式发布只取已审查并合入 `master` 的确定 SHA，记录发布版本、检查结果和备份位置；
不得将尚未合并的工作分支先上线，也不得把开发工作区整体复制到公开目录。

**Merge first, release second.** Committing, pushing, merging, and deploying are
separate operations. A merge does not authorize a production release. Deploy only
a reviewed, merged `master` SHA after explicit release approval, recording the
commit, verification results, and backup location. Never publish an unmerged work
branch or copy the development worktree wholesale to the public root.

### Release checklist / 发布清单

1. 确认工作区、目标服务器/目录和准备发布的 SHA；运行网站与双语检查，缺少依赖或检查失败时停止。
2. 从该提交生成白名单静态资源包；排除 Git、依赖、日志、凭据、编辑器文件、部署/制作工具与生成 bundle。保留实际页面资源和第三方许可证。
3. 检查线上是否有意外变更，先备份当前版本并验证备份可读；再把包传到独立暂存目录，核对文件清单与指纹。
4. 安全切换新旧版本，健康检查失败时回退。HTTP 200 只说明可访问，不证明发布的是预期版本。
5. 验证正式域名页面、关键资源和中英文内容与发布 SHA 一致；涉及界面时完成浏览器复测。记录未完成项，不宣称缓存已全网刷新。
6. 需要回滚时优先恢复已验证的上一发布包；源码修复通过 revert/fix PR 回到 `master`，不 reset/force-push 主分支。记录回退后的实际线上版本与主分支之间的差异。

Verify the source SHA, target, dependencies, and checks; build a static-file
allowlist package from the commit; verify and back up the current production
version; stage and hash-check the new package before switching. Check both origin
and public-domain content against the expected release, not just HTTP status.
Restore a verified release on failure. Reconcile source history through a revert
or fix PR, never a forced reset of `master`.

### Release entry points / 发布入口

`deploy-mac.sh` 与 `deploy.sh` 现在共用 `scripts/release.py`，从脚本位置定位仓库，
不依赖调用者当前目录。无参数或 `--help` 只显示帮助，不连接服务器。
发布脚本只依赖 Python 标准库，两个 wrapper 需要 Bash。

Both wrappers resolve the repository from their own path and delegate to the same
Python-standard-library release implementation. Running without arguments or with
`--help` is read-only and never connects to production.

```bash
bash deploy-mac.sh --help
npm run test:release
# Local package only. Choose a NEW absolute output directory outside this repo.
python3 -B scripts/release.py package --commit HEAD --output "$PACKAGE_DIR"
```

`PACKAGE_DIR` 必须由操作者指定为仓库外的全新绝对目录，父目录已存在。`package` 可检查工作分支，
但只读取指定提交的 Git 对象，不包含未提交修改；这不是发布授权。静态白名单集中在
`scripts/release_remote.py` 的 `PUBLIC_FILES`，新增公开页面/资源应在同一 PR 中更新白名单。
归档必须包含白名单中的全部普通文件，包括第三方许可证；拒绝符号链接、submodule、路径穿越、
重复条目及内容指纹不符。清单、备份、制作/部署脚本不进入公开目录。

`PACKAGE_DIR` must be a new absolute directory outside the repo with an existing
parent. `package` reads committed Git objects only and may inspect a work branch;
it never authorizes deployment. Maintain the explicit `PUBLIC_FILES` allowlist in
`release_remote.py` when adding public assets. Required files and licenses must be
present; links, submodules, traversal, duplicates, and hash mismatches are rejected.

生产发布示例仅在本次发布已获明确授权后执行；先设置自己的 `SSH_KEY` 绝对路径，脚本不读取或
打印私钥内容。不要复制历史本机路径，也不要把凭据提交到仓库。

Run the following only after explicit approval for this production release. Set
`SSH_KEY` to your own absolute key-file path first; do not commit credentials.

```bash
git switch master
git pull --ff-only origin master
# SSH_KEY must already be set to an authorized absolute key-file path.
bash deploy-mac.sh deploy --commit "$(git rev-parse HEAD)" --confirm-production
```

发布门禁与事务：

- 仅接受完整 SHA；本地必须是干净 `master`，且 `HEAD`、指定 SHA 和重新获取的 `origin/master` 一致。
- 检查依赖完整性，运行网站、双语与发布回归测试；不隐式安装依赖，不提供跳过开关，`SKIP_LINT=1` 会失败。
- 固定既有生产目标，不接受任意同步目录；SSH 使用已知主机严格验证、非交互模式，不禁用主机密钥检查。
- 远端通过 `sudo -n` 运行确定提交中的代码，不从可篡改的公开目录加载脚本。需要 Linux、Python 3.10+、Nginx，且支持 `renameat2(RENAME_EXCHANGE)`。
- 站点目录及整个文件树只接受 `root` 或固定部署账号 `ubuntu` 持有，拒绝组/其他用户可写、链接和特殊文件；父目录须由 root 保护。兼容旧站的 ubuntu 所有权，新版本目录由 root 持有；这两个账号均属于可信部署边界。
- 受保护的备份目录下使用互斥锁；先检查 `nginx -t`，备份并回读验证当前站点，再准备邻接目录并原子切换。不修改 Nginx 配置，不进行不必要的 reload。
- 源站与正式 HTTPS 域名逐文件校验状态和内容 SHA256；200 但内容陈旧也失败。源站仅允许同路径跳转到固定域名 HTTPS，此时仍连接本机 443 并验证域名证书/SNI，不绕到 CDN；其余重定向拒绝。失败会回退并验证旧站；回退验证失败明确报错，不报告成功。
- 备份和回执位于服务器 `/var/backups/yspace-releases/<release-id>/`，保留旧目录，不自动清理备份。SSH 中断可能意味着结果未知，先检查对应回执，不能盲重试。

Deploy requires clean `master`, an exact full SHA matching both `HEAD` and refreshed
`origin/master`, complete dependencies, and passing checks. SSH host verification is
strict. The entire existing site must be owned by root or the fixed `ubuntu`
deployment account, with no group/world-writable entries, links, or special files.
Parent directories are root-protected; both root and ubuntu are trusted deployers.
New release directories are root-owned. A non-interactive privileged Linux transaction takes a lock, tests Nginx,
verifies a readable backup, and switches adjacent directories atomically. Source
and public HTTPS bytes must match the release hashes. An exact origin redirect to
the same HTTPS path is checked through loopback port 443 with verified hostname/SNI,
not through the CDN; all other redirects fail. Failures roll back and verify the old site. Receipts and retained backups stay outside the document root.

**缓存边界：** 不自动清理 EdgeOne 缓存，也不加随机参数掩盖旧缓存。正式域名返回旧内容会保守回退；
修复缓存/资源版本问题并再次明确授权后才重发。源站回退不代表所有 CDN 节点已经同步回退。
**验证边界：** 离线故障测试与 CI 通过不等于做过生产实发；首次使用本实现须核查目标和运行条件。
强制终止（SIGKILL）或服务器断电无法保证自动回退，需要根据保留备份和回执人工恢复。

No automatic CDN purge or cache-busting probe hides stale content. Public hash
mismatches cause conservative rollback; origin rollback cannot guarantee every
edge has reverted. Passing fixture tests is not proof of a live production deploy.
SIGKILL or host failure can require manual recovery from the retained receipt and
backup; never blindly retry a transaction whose result is unknown.

## Conventions

- **Indentation**: 2 spaces (enforced by `.editorconfig`)
- **Line endings**: LF
- **i18n**: every visible text on user-facing pages should have a
  `data-i18n="namespace.key"` attribute and a corresponding entry in
  **both** `assets/i18n/en.json` and `assets/i18n/zh.json`
- **Cache busting**: when `site.js` / `i18n.js` / `global.css` change,
  bump `CACHE_BUST` in `assets/js/head-boot.js` **and** the `head-boot.js?v=...`
  reference in every shared-runtime HTML page; otherwise the old bootstrap may
  keep requesting old runtime URLs. Update the demo's `preview.js?v=...` separately.

## Language URLs / 语言 URL

- 主站沿用 `?lang=zh` / `?lang=en`。有效 URL 参数优先于本地偏好和浏览器语言；首次成功加载后使用 replace 补齐参数，用户切换成功后使用 push，以支持前进/后退。其他参数、锚点和 history state 保留。
- 仅对同源双语页面（含独立模型路由演示）的链接传播当前语言。首页、桌面/手机导航、正文和页脚均覆盖；`download`、纯锚点、外链、静态资源、单语 lessons/tools 不改。确需固定另一语言的链接使用 `data-lang-fixed`；新增双语路径时同步 `LOCALIZED_PATHS` 及测试。
- 只有最新一次成功请求才能提交字典、HTML 语言、按钮状态、URL、元信息与本地偏好。加载失败保留上一成功语言；历史导航失败将 URL 恢复为实际显示语言。首次加载失败保留原始 HTML，并显示中英双语错误/重试提示、设置 `data-i18n-error` 和发出 `i18n:error`，不宣称已翻译。
- late partials 调用 `window.__i18n.refresh()`，不通过再次 `setLang(current)` 抢占用户切换。存储被禁用或写满时仍可使用 URL 语言和本页主题切换。独立演示保持原中文默认值，也同步语言 URL 和返回主页链接。
- `npm run test:i18n` 使用 Node 标准库执行真实运行时代码及可控 DOM/网络夹具，覆盖乱序、失败、历史、存储与导航边界；已接入 CI 与发布门禁。它不是实际浏览器、布局或无障碍完整验收。

The main site keeps query-based language URLs. An explicit supported language wins
against storage and browser preferences. Boot replaces the current history entry;
a successful user selection pushes a new one. Back/forward and bfcache restoration
read the URL. Only the latest dictionary request can commit; late partials refresh
without changing the requested language. Storage failures do not abort initialization.

Language is propagated only to known same-origin bilingual pages, including the
standalone demo. Downloads, fragment-only links, external sites, static assets,
and monolingual lessons/tools remain unchanged; `data-lang-fixed` opts out.
New bilingual routes need a `LOCALIZED_PATHS` entry and regression coverage.
Both bootstrap and runtime cache versions must move together.

These are client-side translations: a language URL does not guarantee localized
cards for crawlers that do not run JavaScript. Canonical URLs are unchanged; runtime
Open Graph URLs include the committed language. Node fixture tests supplement,
but do not replace, real browser and accessibility acceptance.

## File layout

```
my-space/
├── index.html, about/, blog/, projects/, resume/, …  ← Pages
├── assets/
│   ├── css/global.css       ← Single design-token CSS
│   ├── js/                  ← head-boot.js, i18n.js, site.js
│   ├── i18n/{en,zh}.json    ← Translation dictionaries
│   └── partials/            ← Shared header / footer fragments
├── lessons/                 ← Long-form Chinese articles (single-language, lint-skipped)
├── tools/                   ← Internal utilities (lint-skipped)
├── scripts/                 ← Validation, release engine and isolated release tests
├── deploy-mac.sh, deploy.sh  ← Explicit, shared release entry points
└── nginx.conf.example       ← Reference server config
```
