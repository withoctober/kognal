# 新项目接入 Kognal 标准流程

一套可由 Agent / 脚本全自动跑通（无需人工点网页）的 6 阶段接入与上线验收清单，覆盖建站配置、数据集成自动绑定、SDK 接入、埋点规范、关键事件与漏斗、最小权限 CI/CD 发版标点以及分层验收。

---

## 阶段 1：建站、采集开关与归因基线（Kognal 侧）

1. **用根域名建站并定好时区**（`hosts` 仅允许填写主域名的子域名；若用 `www.example.com` 建站，后续将无法把根域名 `example.com` 加入 `hosts`）：
   ```sh
   python3 scripts/kognal.py sites create example.com --timezone Asia/Shanghai
   ```
2. **用 `sites update` 一次性定好采集开关与规则**（注意：所有数组字段都是整体替换，后期追加前务必先 `sites get` 读取并合并）：
   ```sh
   python3 scripts/kognal.py sites update example.com \
     --hosts '["www.example.com"]' \
     --performance true \
     --retention true \
     --first true \
     --outbound true \
     --excluded-referrers '["accounts.google.com","checkout.stripe.com"]'
   ```
   - **强烈建议默认开**：`--performance true`（同时涵盖 Web Vitals 与前端 JS 报错）、`--retention true`。
   - **SEO / 投放拉新建议开**：`--first true`（首次 / 末次非直接触达归因，历史数据事后不可回补）。
   - **按需开**：`--heatmaps true`、`--replay true --replay-sample-rate 0.1 --replay-mask-all-inputs true --replay-mask-all-text false`。
   - **回放隐私默认规范（只对重要/敏感信息屏蔽，不打码公开界面文案）**：
     - 服务端初始默认 `maskAllInputs: true`、`maskAllText: true`；启用回放时按最小必要脱敏原则设为 **`--replay-mask-all-inputs true --replay-mask-all-text false`**，保留公开导航、按钮、选项与报错提示可读，所有 `<input>` / `<textarea>` 输入值依然自动遮罩成 `****`（仅在页面主体本身是私有文本且不适合局部标记时才保留 `maskAllText: true`）。
     - 核心业务页（如工具工作区、编辑器、结账页）**只给真正涉敏的局部容器加 `.kognal-block`**（例如用户上传的图片/视频预览及文件名/来源域名、AI 生成结果正文、登录弹窗、联系表单、支付/密钥/个人资料区），**不要把 `.kognal-block` 套在整个工具区 `<section>` 上**，否则回放中整块界面都会变成空白占位。
     - `.kognal-block` 优先加在 `<div>` 等非替换容器上（不要直接加在 `<textarea>` / `<img>` / `<video>` 上），保证回放播放器能渲染完整的斜纹与「隐私区域已屏蔽」提示。
     - 整页涉密的登录态/后台路由使用 `<meta name="kognal-replay" content="off">`，**不要随意把核心业务路径加入 `--replay-exclude-paths`**——因为 `excludePaths` 会**同时停掉该路径的 Web Vitals、前端报错和热力图采集**，仅用于完全不需要任何诊断数据的独立后台或回调页。
   - **属性、URL 与引荐清洗**：
     - 涉及隐私字段时顺手配 `--property-mode blocklist --blocked-keys '["email","token","password"]'`（或严格 `allowlist`）。
     - 若页面通过特定 query 参数区分内容（如 `?tab=`、`?model=`），第一天配好 `--query-keys '["tab","model"]'`（默认会剥离所有 query string）。
     - 接入了 OAuth 登录或第三方支付回调的站点，直接通过 `--excluded-referrers` 排除登录/支付域名，避免注册/付费转化全被归因成第三方跳回页。
3. **自动绑定数据集成（无需去网页手选）**：
   ```sh
   python3 scripts/kognal.py sites bind example.com
   ```
   - 只要在 Kognal 全局已授权过 Cloudflare / Google Search Console / AdSense 账户，该命令会自动按域名唯一匹配并绑定对应资源，并返回 `bound`、`alreadyConnected` 与 `skipped`（`no_match` 或 `ambiguous`）明细。仅在出现新账号未授权或同名多资源冲突时才需人工介入。

---

## 阶段 2：项目绑定与 SDK 接入（基础层）

1. **仓库根目录提交 `.kognal.json`**（仅存非敏感站点声明，不存令牌与地址）：
   ```sh
   python3 scripts/kognal.py project init --site example.com
   ```
2. **本地与测试防污染（保持简单即可，不必专门建多套环境站）**：
   - **本地开发**：默认不配 `siteId`，不加载脚本。
   - **E2E 测试**：按路径模式拦截 `**/api/v1/collect/**` 与 `**/sdk/tracker*.js*`（不硬编码固定域名，避免自部署或切换采集域名时失效）。
3. **按开关选对 SDK（全局公共布局只挂一次）**：
   - 先用 `sites get example.com` 确认开关，再用 `sites snippet` 生成代码：
     - 仅基础流量分析 → `sites snippet example.com --lite`（`/sdk/tracker.lite.js?v=4`）；
     - 开启了 `performance` / `heatmaps` / `replay` 任一项 → `sites snippet example.com`（`/sdk/tracker.js?v=4`）。
4. **第一天接上版本号、隐私遮罩与 404**：
   - 在 `<script>` 标签上传 `data-app-version`（推荐 8 位短 SHA；若团队频繁回滚到旧 commit，改用 `YYYYMMDD-<sha8>` 或 build number 防止版本号撞车）。
   - **严禁调用 `window.kognal.register({ app_version })` 设置版本**：`register` 会持久化进 `localStorage` 且优先级高于 `data-app-version`，会导致老用户发版后永久粘在旧版本号上。
   - 对水合前早期报错覆盖要求高的项目，优先在 `<head>` 使用原生 `<script defer ...>`；使用 Next.js `<Script strategy="afterInteractive">` 时需知悉水合前极早报错可能漏抓。
   - 仅给涉敏局部容器加 `.kognal-block`（上传媒体预览及文件名/来源、生成结果正文、登录/联系/支付/密钥等，优先包在 `<div>` 容器上；不要整块套在工具工作区外层）；整页涉密路由输出 `<meta name="kognal-replay" content="off">`。
   - 在 404 页面输出 `<meta name="kognal-status" content="404">`（或客户端调用 `window.kognal?.notFound()`）。
   - 有登录态的站点按需在登录/登出时调用 `window.kognal?.identify(opaqueUserId)` 与 `window.kognal?.reset()`（严禁传明文邮箱、手机号作为 `userId`）。

---

## 阶段 3：设计“少而精”的业务埋点与属性契约

1. **封装轻量 `trackEvent`**（兜底脚本尚未执行前的首屏极早操作；脚本一旦执行，SDK 内部自带 `/config` 等待队列）：
   - 队列设上限（如最多 20 条），防止广告拦截器导致 `onReady` 永不触发而无限堆积内存；
   - 记录入队时的 `pathname`，若 `onReady` 时已发生 SPA 路由切换则丢弃过期首屏事件，避免归因到错误页面；
   - 在封装层按 Kognal 属性契约做清洗：
     - 属性键必须匹配 `/^[a-zA-Z][\w.-]{0,63}$/`；
     - 属性值**仅允许 `string`（≤512 字符）、有限 `number`、`boolean`**（自动过滤 `undefined` / `null` / 数组 / 嵌套对象，避免触发 `invalid_value_type` 静默丢弃）。

```ts
type TrackValue = string | number | boolean
type TrackProps = Record<string, unknown>

const MAX_QUEUE = 20
const KEY_RE = /^[a-zA-Z][\w.-]{0,63}$/
const pending: Array<{ name: string; props?: Record<string, TrackValue>; path: string }> = []

function sanitizeProps(raw?: TrackProps): Record<string, TrackValue> | undefined {
  if (!raw) return undefined
  const out: Record<string, TrackValue> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (!KEY_RE.test(k)) continue
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v
    else if (typeof v === 'string') out[k] = v.slice(0, 512)
  }
  return Object.keys(out).length ? out : undefined
}

export function trackEvent(name: string, props?: TrackProps) {
  if (typeof window === 'undefined') return
  const clean = sanitizeProps(props)
  if (window.kognal?.track) {
    window.kognal.track(name, clean)
    return
  }
  if (pending.length < MAX_QUEUE) {
    pending.push({ name, props: clean, path: location.pathname })
  }
}

export function flushTrackQueue() {
  if (typeof window === 'undefined' || !window.kognal?.track) return
  const currentPath = location.pathname
  while (pending.length) {
    const item = pending.shift()!
    if (item.path === currentPath) window.kognal.track(item.name, item.props)
  }
}
```

2. **围绕核心闭环埋 6–10 个关键事件**：
   - **进入 / 准备**：`*_selected`、`*_input_started`
   - **核心执行**：开始 `*_started` → 明确终态 `*_completed` / `*_failed` / `*_stopped`
   - **核心价值**：`*_copied`、`*_downloaded`、`signup_success`、`checkout_completed`
   - **诊断属性原则**：`*_failed` 必带结构化诊断字段（`error_code`、`error_stage`、`http_status`、`duration_ms` 等），严禁塞入用户输入原文、邮箱、Cookie 或 Token。

---

## 阶段 4：配置关键事件与主漏斗（口径层）

1. **标星 2–3 个核心成功动作**（可提前预配置，无需等首次上报）：
   ```sh
   python3 scripts/kognal.py events mark --site example.com --name tool_generation_completed
   python3 scripts/kognal.py events mark --site example.com --name tool_result_copied
   ```
   标星后，渠道、落地页、AI 推荐排行会自动计算转化率，且 `releases compare` 会自动按版本对比这些关键事件的转化率变化。
2. **建 1–2 个主链路漏斗（2–8 步）**：
   ```sh
   python3 scripts/kognal.py funnels create --site example.com \
     --label "核心工具主链路" \
     --steps '[{"kind":"pageview","value":"/"},{"kind":"event","value":"tool_input_started"},{"kind":"event","value":"tool_generation_completed"},{"kind":"event","value":"tool_result_copied"}]'
   ```

---

## 阶段 5：最小权限 CI/CD 发版可观测闭环（全程自动化）

1. **用 CLI 自动签发单站窄权限 CI 令牌并直接写入 GitHub Secrets（不要用账户级 `manage` 令牌，也无需打开网页复制粘贴）**：
   - 该令牌（`scope: annotations`）**仅可查询本站基础信息以及读取/创建本站 `annotations`**，无法读取任何报表、SQL 或访问账户内其他站点。
   - 区分两个 UUID：前端 `<script data-site="...">` 用 `publicKey`；CI 打标路径 `/api/v1/sites/{KOGNAL_SITE_ID}/annotations` 用站点内部 `id`。
   - 在项目仓库中可一步自动完成建令牌 + 写 Secrets（依赖本地已登录 `gh` CLI，不将明文令牌打印到终端或日志）：
     ```sh
     SITE_ID=$(python3 scripts/kognal.py sites get example.com | jq -r '.id')
     CI_TOKEN=$(python3 scripts/kognal.py tokens create --site example.com --name "github-ci" --scope annotations | jq -r '.token')
     gh secret set KOGNAL_URL --body "https://analytics.example.com"
     gh secret set KOGNAL_SITE_ID --body "${SITE_ID}"
     printf '%s' "${CI_TOKEN}" | gh secret set KOGNAL_CI_TOKEN
     unset CI_TOKEN
     ```
   - 严禁在 `pull_request` 工作流中读取 `KOGNAL_CI_TOKEN`。
2. **部署工作流两步闭环**（构建期注入版本号 + 部署成功后打标；显式传齐 `title`、`category`、`appVersion`、`commitSha`，且 `continue-on-error: true` 不阻塞发布）：

```yaml
# 构建期注入与发版锚点一致的版本号
- name: Build
  run: |
    SHORT_SHA="${GITHUB_SHA:0:8}"
    echo "APP_VERSION=${SHORT_SHA}" >> "$GITHUB_ENV"
    NEXT_PUBLIC_APP_VERSION="${SHORT_SHA}" npm run build

# 部署成功后自动写入 Kognal 发版锚点
- name: Create Kognal release annotation
  if: success() && github.ref == 'refs/heads/main'
  continue-on-error: true
  env:
    KOGNAL_URL: ${{ secrets.KOGNAL_URL }}
    KOGNAL_SITE_ID: ${{ secrets.KOGNAL_SITE_ID }}
    KOGNAL_CI_TOKEN: ${{ secrets.KOGNAL_CI_TOKEN }}
  run: |
    PAYLOAD=$(jq -n \
      --arg title "Release ${APP_VERSION}" \
      --arg appVersion "${APP_VERSION}" \
      --arg commitSha "${GITHUB_SHA}" \
      --arg description "${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/commit/${GITHUB_SHA}" \
      '{category:"release", title:$title, appVersion:$appVersion, commitSha:$commitSha, description:$description}')
    curl -fsS -X POST "${KOGNAL_URL%/}/api/v1/sites/${KOGNAL_SITE_ID}/annotations" \
      -H "Authorization: Bearer ${KOGNAL_CI_TOKEN}" \
      -H "Content-Type: application/json" \
      -d "${PAYLOAD}"
```

落库后，**Web UI 趋势图与 CLI `stats trend`** 都会在对应时间点自动展示发版标点。

---

## 阶段 6：分层上线验收与防回归

1. **自动化 E2E 护栏**：
   - 加 1 组轻量 E2E 测试，拦截 `**/api/v1/collect/events*`（不发真实网络请求），断言核心事件名、结构化诊断属性完整，且 payload 中不含邮箱、Token 或用户输入明文。
2. **上线后 15 分钟（功能与采集验收）**：
   - 确认当前验收浏览器**未开启** `#kognal-ignore` 且**未命中**站点排除 IP。
   - 亲自走完一遍核心流程后，用账户令牌执行：
     ```sh
     python3 scripts/kognal.py diagnostics --minutes 15
     python3 scripts/kognal.py annotations list --category release
     ```
   - 核对清单：
     - `sdk` / `variant` 与预期一致（`full` 或 `lite`）；
     - `recentEvents` 中核心事件齐全，且 `appVersion`、`props` 完整（注意：单站只读令牌不返回 `recentEvents`）；
     - `drops.events` 与 `drops.properties` 无意外丢弃（注意：`drops` 为进程内存计数，服务端刚重启时会归零）；
     - `annotations list` 可看到刚落库的发版记录，且 Web UI 趋势图对应时段出现绿色标点。
3. **验收完成后隔离团队自身流量**：
   - 让团队成员浏览器访问一次 `https://example.com/#kognal-ignore=<publicKey>`，或在「站点设置 → 排除规则」加入办公固定 IP，避免早期小流量被团队频繁访问拉歪。
4. **放量后 24h / 7d（版本健康对比验收）**：
   - 等新版本累积足够样本（避免 `< 30 visits` 或 Web Vitals `< 20 samples` 噪声）后对比版本健康：
     ```sh
     python3 scripts/kognal.py releases compare \
       --from-version <旧SHA> --to-version <新SHA> --period 7d
     ```
   - 同时抽查 `*_failed` 失败事件趋势（配置了标星关键事件后，`releases compare` 仅对比标星的关键事件，不会自动列出未标星的 `*_failed` 事件）：
     ```sh
     python3 scripts/kognal.py stats events --period 7d --filters '{"app_version":"<新SHA>"}'
     ```
