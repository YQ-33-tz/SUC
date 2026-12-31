# SUC 档案终端

一个纯静态的 SCP 基金会风格个人档案网站，以 **SUC** 为用户自己的档案终端字标。访客无需账号即可阅读全部公开档案；页头另提供仅保存在当前浏览器中的本地注册 / 登录入口。站主在 `/admin` 用表单维护 `content/` 下的 Markdown，保存即提交到 GitHub，并由 GitHub Actions 重新构建、发布到 GitHub Pages。

**线上站点：** <https://yq-33-tz.github.io/SUC/>  
**管理入口：** <https://yq-33-tz.github.io/SUC/admin/>（仅此入口使用 GitHub 身份写入）

## 技术方案

- **内容唯一事实来源：** `content/*.md`，每篇一个文件，YAML frontmatter + Markdown 正文。
- **生成器：** Node.js 静态生成脚本，直接输出完整 HTML。公开页面不加载追踪脚本；注册 / 登录由 `scripts/serve.mjs` 提供的 SQLite 数据库与 API 支持，纯静态托管时自动退回浏览器本地存储。
- **托管：** GitHub Pages；每次推送到 `main` 都触发 `.github/workflows/deploy.yml`，测试 → 生成 → 上传 → 部署。
- **管理面板：** 自托管的 Sveltia CMS `5.26.0`。`scripts/build.mjs` 以 `site.config.json` 为唯一配置源生成 `admin/config.yml`，表单只管理 `archives` 一个集合（新建 / 编辑 / 删除档案、上传可选配图）。
- **认证：** Sveltia 使用 GitHub backend，CMS 的写入能力由 GitHub 校验（当前采用访问令牌方式）。公开页头的注册 / 登录在站点服务运行时使用 SQLite 数据库保存账户与会话（HttpOnly Cookie），纯静态部署或 `file://` 预览时退回浏览器 `localStorage`；两者都不参与 CMS 写入。
- **离线预览：** `dist/` 随仓库保留，可直接双击根目录的 `index.html`（会立即转至 `dist/index.html`）打开首页以及公开页面。CSS、脚本和图片都是相对路径；`/admin` 在 `file://` 下只显示部署说明，不会假装可用。根目录启动页只用于本地预览，GitHub Pages 上传的产物仍然只有 `dist/`。

## 目录结构

```text
SUC/
├─ content/                     # 唯一内容源：24 篇档案（含 1 篇 CMS 验收档案与 8 篇聊斋 SUC 档案）
│  ├─ goc-1079-5-jiangye.md
│  ├─ ex-14-4-yangsuihan.md
│  ├─ suc-adm-001.md           # 由 /admin 实际创建并再次编辑的测试条目
│  └─ …
├─ public/
│  ├─ assets/css/site.css       # 全站样式（响应式、打印、无渐变）
│  ├─ assets/js/site.js         # 索引搜索/筛选、菜单、目录等渐进增强
│  ├─ assets/favicon.svg
│  ├─ uploads/                  # 配图：jiangye.webp、wendigo.webp，CMS 新图也放这里
│  ├─ admin.html                # /admin（GitHub Pages 的无斜杠入口）跳转页
│  ├─ admin/index.html          # 离线提示 + Sveltia CMS 壳与自托管资源装载
│  ├─ admin/config.yml          # 构建时生成的真实 CMS 配置；此文件只是占位/说明
│  ├─ admin/vendor/             # Sveltia 主脚本、chunks、locales、字体与许可
│  └─ .nojekyll
├─ scripts/
│  ├─ build.mjs                 # 校验内容、渲染页面、生成 sitemap / robots / CMS 配置
│  ├─ configure.mjs             # 按仓库一键更新 site.config.json
│  ├─ serve.mjs                 # 本地预览服务器（pnpm dev）：静态文件 + SQLite 注册/登录 API
│  ├─ templates.mjs             # 首页、索引、档案页、说明页、404 的 HTML 模板
│  └─ lib/content.mjs           # frontmatter 解析与校验
│  └─ lib/render.mjs            # Markdown 渲染（原始 HTML 转义、表格包装、目录锚点）
├─ tests/
│  ├─ build.test.mjs            # 7 项生成器 / 安全 / CMS 配置测试
│  └─ e2e.mjs                   # 浏览器冒烟测试（桌面、移动、源码文章、CMS 壳）
├─ dist/                        # 已生成、可直接双击预览的完整静态产物
├─ docs/ARCHIVE_TEMPLATE.md     # 可直接复制的新档案模板与字段说明
├─ site.config.json             # 站名、域名、仓库、分支、分类、状态、认证方式
├─ package.json / pnpm-lock.yaml
├─ .github/workflows/deploy.yml
├─ .editorconfig / .gitignore
└─ README.md
```

## 立即预览

### 双击预览（无需安装任何东西）

用 Edge / Chrome 双击项目根目录的 [`index.html`](index.html)；它会立即打开 [`dist/index.html`](dist/index.html)，也可以直接打开后者。首页的「档案条目」「查看全部档案」「阅览说明」以及单篇档案、搜索、筛选、目录、移动端导航都可以使用。档案配图在 `dist/uploads/`，已随产物打包。`/admin` 在 `file://` 下只显示部署说明，不会伪装成可用；真实后台只在部署后或本地开发服务器中启用。

> `dist/` 是生成结果，不要手改。改 `content/` 或 `public/` 后运行 `pnpm build` 重新生成。

### 本地开发与 CMS

要求 Node.js ≥ 22.5（`node:sqlite` 需要；仓库的 Actions 使用 Node.js 24），包管理器为 pnpm 11。

```powershell
cd SUC
pnpm install --frozen-lockfile
pnpm build                 # 重新生成 dist/
pnpm test                  # 7 项单元/集成测试
pnpm test:e2e              # 可选：需要本机 Edge / Chrome，或设 E2E_BROWSER_PATH
pnpm dev                   # http://127.0.0.1:4173/ ，端口可用 --port 4180 修改
```

访问 <http://127.0.0.1:4173/admin/> 可在本地使用真实 CMS。本地页默认使用随仓库打包的 Sveltia 资源。离线双击的 `file://` 仍只显示部署说明。

### 数据库与账户

`scripts/serve.mjs` 内置 SQLite 数据库（无需额外依赖或数据库服务）：

- 配置文件：`database.config.json`
  ```json
  { "driver": "sqlite", "path": "data/suc.sqlite", "sessionDays": 30 }
  ```
  `path` 相对于项目根目录；也可用环境变量 `SUC_DB_PATH` 覆盖。首次运行自动创建 `data/` 与数据表 `users`、`sessions`，数据库文件不提交到版本库。
- API：`GET /api/health`、`GET /api/me`、`POST /api/register`、`POST /api/login`、`POST /api/logout`。
- 密码使用 `scrypt` 加随机盐保存；会话使用 `HttpOnly`、`SameSite=Lax` Cookie，默认 30 天过期。
- 启动：`pnpm dev`（或 `node scripts/serve.mjs`）。部署到需要联机的服务器时同样运行该服务；若只部署 `dist/` 到 GitHub Pages，注册 / 登录会自动降级为浏览器本地账户。

## 内容模型（`content/*.md`）

每篇档案是一个 UTF-8 Markdown 文件，**文件名只能使用英文字母、数字、点、下划线和连字符**；文件名决定公开 URL：`archives/<文件名去掉 .md>.html`。`/admin` 里填写的「编号」在新建时会转成小写文件名（测试条目编号 `SUC-ADM-001` 对应 `suc-adm-001.md`）。手工新建时推荐文件名直接写编号的小写 slug。

```markdown
---
code: "SUC-000-01"                 # 必填。唯一编号，显示在列表与档案页
title: "新档案标题"                  # 必填。页面大标题
category: "人物档案"                 # 必填。必须是 site.config.json 的 categories 之一
status: "已归档"                    # 必填。必须是 statuses 之一
classification: "S 级权限"          # 可选。有值时显示「档案等级」元数据
summary: "一两句话的档案摘要。"       # 可选。用于首页、索引与档案页副标题
alert: "危险等级 S 级"               # 可选。有值时用警示红显示异常警示
image: "uploads/example.webp"        # 可选。相对站点根目录的 public/ 路径；无图不要写
image_alt: "配图替代文本与图注。"     # 可选。有图时建议填写
source: "来源或版本依据。"            # 可选。显示在档案末尾的来源备注
updated: "2026-12-28"               # 可选。必须 YYYY-MM-DD
order: 100                          # 可选。数值越小越靠前；手工省略默认 999，CMS 新建默认 100
featured: false                     # 可选。true 的条目优先出现在首页，最多取前六条
---

## 一级章节

正文全部是 Markdown：标题（`##` / `###`）、段落、列表、引用、表格、加粗、行内代码、链接、分隔线等。
```

- 支持的字段就是上表这些；拼错或填入未知字段会使构建直接失败，并在错误中给出文件名与原因，避免默默丢内容。
- 新增分类或状态：改 `site.config.json` 的 `categories` / `statuses`，然后 `pnpm build`（CMS 配置与筛选按钮自动同步）。
- 手工添加配图：把文件放入 `public/uploads/`，frontmatter 的 `image` 写 `uploads/<文件名>`（**不写前导斜杠**；CMS 会写入同样的语义值并自动上传图片）。
- 手工增删改后必须运行 `pnpm build`，把 `content/`、`public/` 与更新后的 `dist/` 一并提交；远程保存由 CMS 直接提交 `content/` 与 `public/uploads/`，然后由 Actions 重新生成 `dist/`。
- 可复制模板见 [`docs/ARCHIVE_TEMPLATE.md`](docs/ARCHIVE_TEMPLATE.md)。

### Markdown 书写约定

档案模板统一采用「引用块写收录规则 → 编号章节（`## 01 / 档案等级` 这类写法可读且稳定）→ 表格列字段 → 条目化正文 → 来源备注」的结构。原设定中存在歧义、缺项或未确认的内容，原样记录为「待确认 / 仅存名称 / 不补写」，不要替作者补设。警示红只用于 `alert`（真实危险或异常标记），普通信息用骨白与中性灰。

在 CMS 的富文本编辑器里普通输入即可；若要精确控制 Markdown 段落、列表等，可点编辑工具栏的 **「以 Markdown 编辑」** 切换到源码模式。验收时测试档案即由源码模式写入了标题、段落与列表。

## `/admin` 管理面板

### 登录方式（当前：GitHub 访问令牌）

1. 打开 <https://yq-33-tz.github.io/SUC/admin/>。首次加载会从 CDN 获取 Sveltia 界面脚本及固定版本的图标字体；如果 CDN 不可达会自动改用站内 `admin/vendor/` 的自托管副本。界面加载完成前会显示 SUC 载入提示，不会出现任何公开页面的登录框。
2. 点击 **「使用访问令牌登录」**。
3. 把 GitHub 的访问令牌粘贴到「个人访问令牌」输入框，点击「登录」。令牌只保存于当前浏览器的本地存储，不会进入仓库或站点文件。

令牌由 GitHub 颁发，Sveltia 通过 GitHub API 读取、提交仓库；它不是自建账号密码。访客访问 `/`、`/archives/`、档案页、`/about.html` 均不加载 CMS，不要求登录。

### 创建最小权限的令牌

1. 登录 GitHub，打开 <https://github.com/settings/personal-access-tokens/new>。
2. **Token name**：任意，例如 `SUC Archive CMS`；**Expiration**：按自己习惯（推荐 90 天，到期重新生成）。
3. **Repository access** → **Only select repositories** → 选择 `SUC`（如果仓库已转移，选你自己的那个）。
4. **Repository permissions** → **Contents: Read and write**（其余保持默认；Metadata 会自动为只读）。
5. 点击 **Generate token** 并复制。令牌只显示一次。

如果使用经典令牌（Classic PAT），勾选 `repo` 权限即可。不要把令牌写进文件、截图或 Issue。要退出某个浏览器，在 Sveltia 右上角头像菜单里退出登录；要撤销权限，在 GitHub 的令牌设置页删除/撤销该令牌即可。

> 需要所有操作在浏览器内完成时，可以把令牌保存在自己的浏览器里长期使用；会话过期或换设备时，重新生成并粘贴一次即可。这是本站唯一需要手动的配置。管理员忘记令牌不会影响访客页面。

### 可选的 GitHub OAuth 按钮（非必需）

如以后希望用 GitHub OAuth 弹窗登录而不是令牌，可部署 [Sveltia CMS Authenticator](https://github.com/sveltia/sveltia-cms-authenticator)（Cloudflare Worker 等），然后执行：

```sh
pnpm configure --repo YQ-33-tz/SUC --auth oauth,token --auth-base-url https://你的认证服务地址
pnpm build
```

这需要额外托管一个认证中转服务；**当前站点未启用它，也不需要它**。当前交付只需上面的最小令牌步骤。

### 在面板里新建 / 修改 / 删除

1. 登录后进入「档案」集合，能看到每个 Markdown 条目的 `编号 · 标题` 和当前数量。
2. **新建**：点右上角「新建」，填写必填的编号、标题、分类、状态与 Markdown 正文；需要时设置档案等级、摘要、异常警示、配图（点击上传，图片进 `public/uploads/`）、配图说明、来源备注、修订日期、排序值、是否首页展示。右上角「保存」即提交一次 Git commit 到 `main`，提交信息形如 `Create 档案 “suc-adm-001”`。表单校验会阻止空必填项或非法日期。
3. **编辑**：在列表点条目，改完保存，GitHub 上生成 `Update 档案 “suc-adm-001”` 提交。
4. **删除**：勾选列表左侧复选框，或进入条目后使用「删除」；按提示确认，生成删除提交。
5. GitHub Actions 检测到 `main` 有新提交后自动重新生成并部署，通常约 1 分钟。刷新公开页面即可看到新增/修改/删除；GitHub Pages 上的公开站点没有服务端缓存，账户数据库由另运行的 `scripts/serve.mjs` 提供。可在 Actions 页面查看每次运行：<https://github.com/YQ-33-tz/SUC/actions>。

验收记录（2026-12-28）：在 `/admin` 表单新建了 `SUC-ADM-001 · 写入验证记录`，Sveltia 自动提交 `6cc31ff…`（Create 档案 “suc-adm-001”），生成 `content/suc-adm-001.md`；随后在面板的 Markdown 源码模式补充标题、段落与列表并保存，提交 `5c1aa2c…`（Update 档案 “suc-adm-001”）；对应 GitHub Actions 运行成功，线上档案页与列表出现该条目。完整证据保存在交付说明中，测试档案也作为站务档案的正常内容保留，可随时在 `/admin` 中删除。

## GitHub Pages 部署

当前仓库已经完成以下配置，日常内容维护不需要再操作这些步骤：

1. 仓库 `YQ-33-tz/SUC` 的 Settings → Pages → Build and deployment → Source 选 **GitHub Actions**。仓库里的 `.github/workflows/deploy.yml` 使用官方 `actions/checkout`、`pnpm/action-setup`、`actions/setup-node`、`actions/configure-pages`、`actions/upload-pages-artifact`、`actions/deploy-pages`，权限只有 `contents: read`、`pages: write`、`id-token: write`。无需手动上传 `dist/`，也无需 gh-pages 分支。
2. 推送到 `main`（或在 Actions 手动点 `Run workflow`）触发部署；产物路径 `dist`，job 内置生成步骤 `pnpm test` 与 `pnpm build`。
3. 如果日后把仓库改名、转移到其他账号，或想换域名：编辑 `site.config.json` 的 `siteUrl`（必须以 `/` 结尾）、`repo`、`branch`，或运行：

   ```sh
   pnpm configure --repo <owner>/<repo>
   # 自定义站点地址：
   pnpm configure --repo <owner>/<repo> --site-url https://example.com/SUC/
   pnpm build
   ```

   `pnpm configure` 只更新 `site.config.json` 中相应字段并在写盘前校验格式；不传 `--repo` 时不会改 `siteUrl`。改完提交并推送，确保 Pages 的 Source 仍是 GitHub Actions。自定义域名还需要在 Pages 设置中填写 Custom domain 并配置 DNS。

GitHub Pages 上 `/admin` 与 `/admin/` 都能到达面板：`public/admin.html` 负责无尾斜杠重定向，`public/admin/index.html` 是真正的面板页；构建配置自动把 `public_folder` 改为站点的 `/SUC/uploads`。所有访客页面的资源使用相对链接，因此在项目站点路径与双击 `file://` 预览下均可用；`robots.txt` 与 `sitemap.xml` 使用 `siteUrl` 生成绝对地址。

## 自定义外观与站点配置

`site.config.json` 可改：显示名 `name`、字标 `wordmark`、副标题 `tagline`、SEO 描述 `description`、线上地址 `siteUrl`、仓库 `repo`、分支 `branch`、认证方式 `authMethods`、认证中转 `authBaseUrl`、分类 `categories`、状态 `statuses`。改完运行 `pnpm build`。

主要 CSS 变量位于 `public/assets/css/site.css` 顶部：`--bg: #0c0c0c`（近黑）、`--paper: #f4f4f4`（骨白）、`--danger: #c80005`（只用于危险/异常标记）、中性灰阶、最大正文宽度与间距。不要加入渐变或花哨动效；等宽字体只用于编号、机读状态、导航注记，中文正文使用系统无衬线字体。`prefers-reduced-motion`、键盘焦点、印刷样式、移动端单列与表格横向滚动均在样式中处理。

页面结构：首页（八卦花钱徽记与紧凑字标 `SUC`、Secure / Utilize / Crush 释义与宣言、开站虚构声明弹窗、精选档案条目、统计、索引入口）→ `/archives/` 档案索引（搜索框、分类筛选、状态标签）→ `/archives/<slug>.html` 单篇档案（编号、标题、分类、状态、可选档案等级、摘要、配图与图注、可选异常警示、桌面目录、正文、来源、上一份/下一份）；另有 `/about.html` 阅览说明与站点地图、404 页。页头右上角提供本地注册 / 登录入口，注册内容仅写入本机浏览器；`/admin` 的入口只在页脚以「维护入口」低调链接。

## 配置与内容校验 FAQ

- **构建失败并提示 frontmatter 无效**：按终端里的文件名与字段名修正。必填 `code/title/category/status`；可选字段见上表；`order` 必须是整数，`featured` 必须是布尔值，`updated` 必须是 `YYYY-MM-DD`。`category` 或 `status` 不在 `site.config.json` 列表中也会明确报错。
- **`/admin` 一直载入或图标显示为英文单词**：先确认访问的是已部署 HTTPS 的 `https://<owner>.github.io/<repo>/admin/`，不是 `file://`；查看浏览器控制台网络错误。页面会先探测固定版本的 unpkg 资源：可达则从 CDN 加载 Sveltia 界面脚本和图标字体；不可达时使用站内 `admin/vendor/` 的自托管副本。可以试 `?local=1` 强制使用站内 Sveltia 脚本（本地预览服务器默认如此）。若 GitHub Pages 与 unpkg 都被网络阻断，后台界面无法完整载入，但访客静态页面与已构建产物不受影响。
- **令牌登录失败**：确认令牌未过期、是给正确仓库的 `Contents: Read and write`（细粒度）或含 `repo`（经典）；确认仓库默认分支为 `main`；在无痕窗口重试。不要把令牌发给他人或贴进 Issue。
- **本地可登录保存，但线上保存没反应**：检查是否用 `https://…` 且在 `admin/` 尾部有斜杠；确认 Pages 不是旧部署（Actions 最新 run 成功）。保存后 Actions 需要约一分钟，内容提交本身可在仓库 Commits 立刻看到。
- **配图不显示**：手工 frontmatter 用 `uploads/name.webp`，文件实际在 `public/uploads/name.webp`；CMS 上传的图片也写入同一目录。运行 `pnpm build` 后 `dist/uploads/` 才会更新。
- **想恢复纯在线编辑无需本机 Node**：可以。CMS 的保存/构建发生在 GitHub；本地 Node 只用于开发/测试与预览。面板本身是纯静态页面，无需本地服务端。

## 许可与内容

SUC 是个人虚构设定企划的档案终端。它借用 SCP 基金会及其衍生社区在档案排版与克制语气上的表达方式，但与 SCP 基金会没有隶属关系，也不自称官方版本；所有条目、人物与规则均为个人创作或整理，不指向任何现实机构、人物或事件。Sveltia CMS 及其随附资源遵循其自身的开源许可（见 `public/admin/vendor/LICENSE.sveltia-cms.txt` 等）；管理界面使用的 Fontsource 字体（Source Sans 3、Noto Mono、Material Symbols Outlined）遵循其各自的开放字体许可。示例档案与配图来自用户提供的个人设定文档与图片。
