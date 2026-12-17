# YSpace — Personal Portal

A static, hand-crafted personal website. No frameworks, no build tools — just HTML, CSS, and vanilla JS.

## Design

Design system inspired by [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) (Vercel style). Includes:

- Shadow-as-border technique
- Dark/light theme with CSS custom properties
- Responsive mobile-first layout
- Scroll-triggered animations and a progressively enhanced Three.js hero
- Accessible navigation (ARIA labels, keyboard support)
- A locally hosted, pinned Three.js 0.180.0 point cloud with a static SVG fallback; reduced-motion and data-saving preferences skip the module, and rendering pauses offscreen or in the background
- Bilingual project descriptions, explicitly labeled research plans, and curated links to original Chinese technical articles on yeranyang.cn
- 首页与 Blog 的文章标题、摘要均随语言切换；中文保留原标题，英文显示译题。正文链接仍标明原文语言，译题不代表已有英文全文。
- Article titles and summaries on the homepage and Blog follow the selected language: original titles in Chinese, translated titles in English. Links retain the original-language label; translated titles do not imply English full-text editions.

## Structure

```
/                                → Portal Home
/about/                          → Personal Introduction
/resume/                         → Online Resume
/projects/                       → Project Gallery
/projects/ai-explainer/          → AI Explainer (interactive demo)
/projects/personal-portal/       → Portal Architecture (this site)
/blog/                           → Blog List
/blog/launching-a-personal-portal/ → Sample Article
```

## Workflow and deployment / 协作与发布

`master` 是唯一集成主分支。改动使用短期分支，经 PR 审查和检查后合并；正式发布需单独确认，
只发布已合入 `master` 的确定提交。不维护长期 `develop`，不先上线工作分支再补合并。

Use short-lived branches and reviewed PRs into `master`. Production releases require
separate approval and must use a verified commit already merged into `master`.
No permanent `develop` or branch-first production releases.

完整分支规范、检查要求、发布白名单、备份和回退约定见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
不要把开发工作区整体复制到生产。发布入口只接受已检查的干净 `master` 提交，使用静态白名单、
备份、原子切换和失败回退。GitHub 自动检查仅校验，不部署；远端分支保护须另行配置。

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the branch policy and release checklist.
The release entry point uses a checked, clean `master` commit, a static-file
allowlist, verified backup, atomic switch, and rollback on failed verification.
GitHub checks validate only; they do not deploy or configure branch protection.
Serve locally for development:

```bash
cd my-space
python3 -m http.server 8080
```

## Tech Stack

- **HTML5** — Semantic markup
- **CSS3** — Custom properties, Grid, Flexbox, animations
- **JavaScript** — Vanilla ES6+; optional Three.js hero, vendored locally with its MIT license (no bundler or CDN required)
- **Fonts** — Space Grotesk + JetBrains Mono (via Google Fonts)

## Quality

The site is linted with HTMLHint, Stylelint, ESLint, and a tiny custom
JSON validator. Run all checks below before merging or releasing. Release tests
use isolated fixtures and mocked network operations, never production credentials.
See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, review, and release requirements.

```bash
# Validation/release: Node.js 22.22.2+ (22.x); also supported: 24.15+ (24.x), 26.x.
# Python 3.10+; no system runtime is installed or upgraded by this project.
npm ci --ignore-scripts --no-audit --no-fund
npm run lint           # JSON, HTML, CSS and JS
npm run check:refresh  # bilingual keys, curated links/dates, status boundaries and vendor integrity
npm run test:release   # packaging, preflight, failure handling and rollback
npm run test:i18n      # URL/history/navigation, async language and storage regressions
npm run test:toolchain # included in lint: installed versions, glob compatibility and linter failure gates
```

检查工具已迁移至 ESLint 10 / Stylelint 18，使用精确版本与锁文件；HTMLHint 的 glob 安全修复为限定范围的临时 override，移除条件和验证见 [依赖维护](./CONTRIBUTING.md#dependency-maintenance--依赖维护)。Three.js 与视频制作工具继续固定原版本，待真实渲染验收后单独升级；本轮未修改网站视觉或系统级运行环境。

Validation uses ESLint 10 / Stylelint 18 with exact versions and a lockfile. The
scoped HTMLHint/glob security override, regression coverage and removal criteria
are documented in CONTRIBUTING. Three.js and video tooling remain pinned pending
real rendering acceptance; this upgrade does not change site visuals or system runtimes.

## 模型路由演示 / Model-routing study

`demos/model-router/` 保存独立的中英文 flowchart 演示，不改动首页导航，也不依赖网站构建步骤。从仓库根目录启动静态服务器后，访问 `/demos/model-router/`；使用 `?lang=en` 查看英文。演示支持首选成功与超时回退两种场景、暂停与拖动、减少动态和手机文字流程。

The standalone bilingual study lives in `demos/model-router/`, without changing the homepage navigation or adding a site build step. Serve the repository and open `/demos/model-router/` (`?lang=en` for English). It includes two scenarios, playback controls, reduced-motion support, and a readable mobile flow.

- 模型和请求是演示夹具；实际 SDK 路由行为已离线验证，不调用线上模型，也不提供模型性能排名。
- Models and requests are fictional fixtures. Routing behavior is verified offline against the real SDK; no live model calls or performance rankings are involved.
- 档位参与排序；回退由可重试调用错误触发，并受候选、次数和流式模式限制。不是逐回答内容质量评分。
- Tier matching affects ranking. Fallback follows retryable call errors within candidate, attempt, and streaming limits; it is not per-answer quality scoring.
- `verified-traces.json` 是六类场景的裁剪验证摘要，不是原始 trace；已省略随机 ID、耗时及成本。
- `verified-traces.json` is a compact summary of six scenarios, not a raw trace; random IDs, timing, and cost are omitted.
- `poster-zh.png` / `poster-en.png` 是静态关键帧。MP4 尚未生成：本机渲染浏览器启动失败；合成源 lint 通过不等于视频渲染成功。
- The PNGs are keyframes. MP4 export remains incomplete because the local render browser failed to launch; passing composition lint does not prove rendering works.

视频制作依赖与网站隔离。预览无需安装 HyperFrames；仅需编辑或尝试渲染时运行以下命令（Node.js 22.19+）。
Video tooling is isolated from the website. Previewing needs no HyperFrames installation; for composition validation or a render attempt, use Node.js 22.19+:

```bash
npm ci --prefix demos/model-router
npm --prefix demos/model-router run check
# Optional render attempts; currently blocked on the local browser environment.
npm --prefix demos/model-router run render:zh
npm --prefix demos/model-router run render:en
```

要复跑 SDK 验证，先准备 [Adaptive Model Router](https://github.com/guangyang1206/adaptive-model-router) 的独立干净副本，基线为 `32ef6ed9de87832bdbd2cd932d5e6d3af987fab1`，并令 `AMR_ROOT` 指向该副本。以下命令只读取源码，生成的 bundle 不提交。
To reproduce the SDK checks, prepare a separate clean checkout of Adaptive Model Router at the commit above and set `AMR_ROOT` to it. These commands read its source without modifying that repository; the generated bundle is not committed.

```bash
mkdir -p demos/model-router/.build
./demos/model-router/node_modules/.bin/esbuild "$AMR_ROOT/packages/sdk/src/index.ts" \
  --bundle --platform=node --format=esm --external:@huggingface/transformers \
  --outfile=demos/model-router/.build/router-sdk.mjs
node demos/model-router/verify-router.mjs
```

仅将源码、锁文件、验证摘要和关键帧纳入版本管理；依赖目录、生成 bundle、视频和临时截图不提交。
Only source, the toolchain lockfile, verification summary, and keyframes are tracked. Dependencies, generated bundles, video exports, and temporary screenshots are excluded.

## License

MIT
