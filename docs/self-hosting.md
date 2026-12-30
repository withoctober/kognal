# Kognal 网站统计

使用 TanStack Start、Tailwind CSS 和 shadcn/ui。一个管理员管理多个站点。PostgreSQL 16 保存账号、站点、目标、漏斗、细分和告警配置。ClickHouse 26.8 保存页面浏览、自定义事件、访问归属、页面快照和 AI 爬虫请求。概览、转化漏斗、路径、留存等报表在 ClickHouse 内用 SQL 聚合。

## 界面语言

首次访问默认使用 English。登录页和公开分享页可直接切换语言，登录后在账户菜单的 Language（语言）中选择 English 或简体中文。偏好保存在当前浏览器的 `kognal.locale` Cookie 中，有效期一年。导出报表跟随界面语言，切换语言保留当前筛选和站点时区。自定义名称、页面内容和旧版告警原文保持不变。

翻译位于 `src/i18n/locales/{en,zh-CN}`，按业务模块维护。新增文案时同步更新两个词典。运行 `node --test tests/i18n.test.mjs` 检查翻译键和插值参数。

## 站点图标

打开站点列表或切换站点时，Kognal 服务端从站点 HTTPS 首页读取 `rel="icon"` 和 `apple-touch-icon`，找不到可用图标时依次尝试根目录的 `favicon.ico`、`favicon.svg` 和 `favicon.png`。全部失败时界面显示域名首字母。每个服务进程最多缓存 128 个域名，成功缓存 24 小时，失败缓存 10 分钟，重启后按需重新抓取。

## 设置中心

升级前运行 `npm run migrate`，为现有管理员补充设置字段。通过右上角头像进入「设置」（`/settings`）。

- 「账户与安全」可以修改显示名称、登录邮箱和密码。修改邮箱和密码时需验证当前密码。新密码至少 12 位。修改密码会退出其他设备，也可单独执行「退出其他设备」。当前会话和 API 令牌继续有效。
- 「外观与偏好」可以切换当前浏览器的语言和主题，并选择登录后打开上次访问的站点、全部站点或指定站点。从站内链接登录时优先返回原页面。
- 「全局设置」可预填新建站点的时区，不改变已有站点的时区。看板优先使用链接参数，其次使用本浏览器记住的站点偏好，最后使用全局时间范围和对比方式。关闭记忆会暂停读取和更新本站偏好。常规看板可关闭自动刷新或每 30 秒、1 分钟、5 分钟刷新。开启刷新时实时看板仍每 10 秒刷新。
- 「全局排除 IP」对所有站点的后续浏览器采集和回放生效，与各站点排除规则同时使用。只保存公网 IP 摘要。反向代理部署需先正确配置客户端地址转发。
- 「账户 API 令牌」沿用原有令牌和权限，旧地址 `/tokens` 会跳转到这里。

## Docker Compose

首次部署在项目目录的 `.env` 中分别设置 `POSTGRES_PASSWORD` 和 `CLICKHOUSE_PASSWORD`。以下命令只生成缺少的密码。已有单库数据时先按下方升级步骤导入历史。

~~~sh
umask 077
touch .env
for key in POSTGRES_PASSWORD CLICKHOUSE_PASSWORD; do
  grep -q "^${key}=" .env || printf '%s=%s\n' "$key" "$(openssl rand -hex 32)" >> .env
done
docker compose up -d --build
docker compose exec app node scripts/create-admin.mjs
~~~

按提示填写邮箱，保存终端显示的随机密码。打开 http://127.0.0.1:3000 登录，添加被统计的网站域名，然后将看板生成的脚本复制到网站的 `<head>`。域名要与浏览器里的主机名一致，包括 www。初次打开网站后看板自动切换到报表。

对外接入时，将统计域名的 HTTPS 反向代理指向本机 3000 端口，并通过该域名打开管理界面复制脚本。由受信代理覆盖 `X-Forwarded-For` 为真实客户端地址、`X-Forwarded-Proto` 为请求协议后，在 `.env` 设置 `TRUST_PROXY=1` 并重新创建应用容器。使用默认配置时按直连地址识别访客。可用 `APP_PORT` 调整宿主机端口。

Compose 内部通过 `http://clickhouse:8123` 访问 ClickHouse，用户名和库名均为 `kognal`。数据库仅在内部网络提供服务，数据分别保存在 `pgdata` 和 `ckdata` 卷中。`migrate` 等待两个数据库健康后建表，成功后启动应用。`/readyz` 检查两库的表能否读取。

### 使用预构建镜像部署（GHCR）

`main` 分支和版本标签通过 CI 后，GitHub Actions 会将多架构镜像（`linux/amd64`、`linux/arm64`）推送到 `ghcr.io/withoctober/kognal`。在部署目录准备好 `compose.yaml` 和 `.env` 后，可直接拉取镜像启动（也可以在 `.env` 中通过 `KOGNAL_IMAGE` 固定到特定版本标签或完整提交 SHA）：

~~~sh
docker compose pull
docker compose up -d --no-build
docker compose ps -a
curl -fsS http://127.0.0.1:3000/readyz
~~~

### 已有 ClickHouse 实例升级

六张宽表的定义见 [db/clickhouse.sql](../db/clickhouse.sql)。升级前备份配置、PostgreSQL、ClickHouse 和回放卷。保留旧镜像和旧库。新镜像和 Compose 文件就位后，暂停所有旧写入，再按月复制到**单独的空库**。例如旧库为 `kognal` 时执行以下步骤。

~~~sh
docker compose stop app
docker compose exec -T clickhouse sh -c 'clickhouse-client --user "$CLICKHOUSE_USER" --password "$CLICKHOUSE_PASSWORD" --query "CREATE DATABASE kognal_wide"'
docker compose run --rm --no-deps -e CLICKHOUSE_DB=kognal_wide migrate node scripts/migrate.mjs --from=kognal
~~~

脚本从旧表读取 `FINAL` 结果，在目标库暂存并核对每站行数及标识摘要，通过后才改名。中断时只在专用目标库重跑。六表齐全时会跳过导入。不要先对目标库执行普通建表。旧快照只保留最后一次累计值，历史归因和账号无法反推出当时的匿名身份。

核对浏览量、访客、会话、事件和回放后，在部署目录 `.env` 写入 `CLICKHOUSE_DB=kognal_wide`，执行 `docker compose up -d --no-build` 并检查 `/readyz`。切换前失败可以恢复旧配置和镜像，切换后若已产生新写入，应先备份并对账再回退。六表均按 UTC 月分区。页面和事件追加写入，短期重试由单进程缓存拦截，跨实例重试可能留下重复行。

### 从单库版本升级

先备份 PostgreSQL 和已有的 ClickHouse 数据，保留原 PostgreSQL 密码，补齐 ClickHouse 密码。停止旧版应用和其他采集写入，运行以下命令。

~~~sh
docker compose stop app
docker compose build app
docker compose up -d db clickhouse
docker compose run --rm migrate node scripts/migrate.mjs --import-events
docker compose up -d
~~~

直接运行 Node.js 时使用 `npm run migrate -- --import-events`。该选项仅用于仍有旧版行为表的数据库。按站点每批最多导入 5000 行，保留事件 ID、访问顺序和归因。仅导入一次，失败后换空库重试。迁移保留 PostgreSQL 旧表，新上报仅写 ClickHouse。恢复采集前请对照两库的事件数和爬虫请求数。切换后新增的数据需单独备份。

## 本地开发

使用 Node.js 24。预先创建两个数据库，在 `.env` 中设置 PostgreSQL 的 `DATABASE_URL` 以及 ClickHouse 的 `CLICKHOUSE_URL`（HTTP 地址）、`CLICKHOUSE_DB`、`CLICKHOUSE_USER` 和 `CLICKHOUSE_PASSWORD`。开发时运行以下命令，管理员只需创建一次。

~~~sh
npm ci
npm run migrate
npm run admin
npm run dev
~~~

执行 `node scripts/seed-demo.mjs` 可创建演示站。脚本在 PostgreSQL 临时表中生成模拟数据，再导入 ClickHouse。已有同名站点时保留原数据。 演示站还会生成 12 条模拟回放，包含图片压缩、上传重试、海报编辑和注册等流程。在访问回放中筛选「运行环境 = demo」即可查看。过去 24 小时内已有这批样本时，重复执行会跳过生成。生成脚本和应用需使用同一个 `REPLAY_DATA_DIR`。

生产构建使用 `npm run build`，构建后可执行 `npm run check` 检查类型。运行时从项目根目录执行 `npm start`。数据库连接和会话仅由服务端处理。

运行 `npm test` 可执行单元测试。要覆盖真实采集和统计 SQL，先对隔离的两套测试库运行迁移，再执行 `TEST_ANALYTICS=1 npm test`。测试账号需要 ClickHouse 的 `ALTER DELETE` 权限清理本次生成的记录。

### 混合负载压测

仅使用隔离的 PostgreSQL 和 ClickHouse 测试库。迁移、创建测试管理员并构建应用后，在本机运行 `HOST=127.0.0.1 PORT=3000 TRUST_PROXY=1 npm start`。压测脚本通过转发头模拟多个来源 IP，测试服务只监听回环地址。另开终端，使用相同的数据库配置运行以下命令。

~~~sh
TEST_ANALYTICS=1 TEST_STATS_URL=http://127.0.0.1:3000 npm run benchmark -- 1000000 20 30
~~~

三个参数依次为历史事件数、每秒上报次数（最多 100）和持续秒数。脚本创建临时站点，生成近 29 天的页面和事件，同时发送 HTTP 页面浏览请求并循环执行两个 30 天看板查询和一个实时查询。看板耗时包含服务端报表计算，不含浏览器渲染。脚本输出各组成功数、失败数、P50 和 P95，核对成功上报数、入库数和唯一事件 ID 数，结束时清理临时数据。请求失败或核对不一致时退出码非零。

## 事件与目标

脚本自动记录首次浏览和 SPA 路径变化。注册确认成功后调用 `window.kognal?.track('signup_success')`，在看板的“目标转化”里按同名事件添加目标，或直接匹配页面路径。重复保存相同类型、取值和属性条件会更新对应目标名称。

在「站点设置 → 事件管理」中，可以按事件名或属性名搜索本站留存的自定义事件和自动采集事件，查看累计次数和最近上报时间。流量分析的「事件」列表按所选时间范围展示统计和详情。

在「事件管理」中点亮星标即可设为关键事件。星标对应本站同名且不限制属性的转化目标。取消星标并确认后会删除该目标，保留原始事件和带属性条件的目标。两种操作都会按新规则重新计算历史报表。

在「站点设置 → 域名与采集 → 自定义属性采集模式」中设置 `register` 和 `track` 共用的规则。自动采集只接收调用时传入的属性，不会自动读取表单或页面内容。

| 模式 | 行为 |
|---|---|
| 自动采集（默认） | 接收所有合法属性，忽略已保存的名单 |
| 白名单模式 | 只接收名单中的属性，留空时不接收任何自定义属性 |
| 黑名单模式 | 排除名单中的属性，留空时接收所有合法属性 |

两份名单分别保存，每份最多 32 个属性名，以逗号分隔，区分大小写。属性名以英文字母开头，最多 64 个字符，可包含英文字母、数字、下划线、点和短横线。属性值仅接受不超过 512 个字符的字符串、有限数字和布尔值。请勿传入个人信息、密码或令牌。

升级时请同步更新 `/sdk/tracker.js`。已有非空白名单的站点沿用白名单模式，其余旧站点默认自动采集。若原先依赖空白名单阻止全部自定义属性，请显式选择白名单模式并留空。模式只影响自定义属性，内置字段、外链、下载、表单的固定字段和引荐参数仍按各自的规则采集。

~~~js
window.kognal?.track('signup_success', { plan: 'pro', amount: 49, is_trial: false })
~~~

- 点击事件可看趋势、发生页面和属性分布。选择属性会筛出发生过相应事件且属性匹配的访问。访问中的其他页面仍可见。目标和漏斗步骤可填写 `plan=pro`、`amount=49` 或 `is_trial=false`。数字字符串用双引号，例如 `plan="49"`。
- 外链点击、文件下载、表单提交在站点设置分别开启，默认关闭。事件名为 `outbound`、`download`、`form`。外链和下载只采集域名、路径及文件扩展名，移除查询与片段。外部下载优先归入下载。表单只记录 `data-kognal-form`、表单 ID 或 anonymous，提交不代表业务成功。自动事件仅在命中转化目标时计为互动。
- 点击目标看本期、对比期趋势与渠道、来源转化。目标筛选只收窄前面的访问看板，目标表的分母仍取筛选该目标前的访问数。一个访问内多次完成相同目标只计一次转化访问。
- 看板底部可以管理 2–8 步漏斗。页面按精确路径匹配，事件按名称和可选属性匹配。顶部日期和筛选决定哪些访客进入漏斗，每人以所选时段内首次符合条件的第一步为起点，按这次访问的来源、渠道、国家和设备归因。
- 转化窗口可选 30m（默认）、24h、7d、30d。从起点连续计时，截止时刻也计入。后续步骤可以跨访问、跨天、超出报表结束时间，需按顺序完成，允许穿插其他操作。重复进入不重置计时。跨天关联需要稳定的访客标识，例如开启跨日识别后的浏览器访客 ID。按日生成的匿名标识无法跨天关联。
- 默认展示按名称排序的第一个漏斗。深色代表到达，浅色代表相对上一步的流失。打开「瓶颈诊断」可查看各步及全程中位耗时，按来源、渠道、国家或设备对比进入人数前 100 的分组，展开一行可查看各步到达人数。

## 公共属性与用户识别

先运行 `npm run migrate`，使用新版本的 `/sdk/tracker.js`。若使用白名单模式，请将 `plan, language, model` 加入白名单。应用版本和运行环境可以用脚本标签的 `data-app-version` 和 `data-environment` 提供，也可以在注册公共属性时设置。

~~~js
// 登录成功后，传业务系统内部的稳定 ID。换号时先识别，再注册新账号属性。
kognal.identify('user_123')
kognal.register({
  plan: 'pro',
  language: 'zh-CN',
  app_version: '1.2.0',
  environment: 'production'
})
kognal.track('generate_image', { model: 'flux' })

// 退出登录时调用
kognal.reset()
~~~

- `register` 合并属性并在本站的第一方 localStorage 保存，后续页面、手动和自动事件均携带。属性采集规则同时在浏览器和服务端生效。单次事件同名属性优先，只影响该次事件。注册前已发出的页面浏览不会被改写。首屏需要的版本和环境可直接写入脚本标签。
- `identify` 接受 1–128 字符的内部 ID 或有限数字，登录状态在本站持久化。业务 ID 会用于后台查询和筛选，可能出现在筛选网址中。不要传手机号、邮箱、令牌等敏感内容。标识由调用方声明，仅用于统计。浏览器访客和业务账号分别统计。
- 登录后新上报才记录账号，已有匿名行保持原样。仅调用 `identify` 不增加 PV 或业务事件。
- `reset` 清除当前账号、注册属性、匿名标识及首次归因。直接切换账号同样清除旧状态。如果重置后在同一页面继续触发事件，脚本会先补一条新身份的页面浏览，让事件归属独立访问。
- 看板底部「公共属性」按当前筛选显示最近 30 条页面和事件。可查看单条记录，按关联用户或注册属性筛选，也可以在顶部选择新老访客、登录状态、版本、时区和可视区域。时间统一按站点时区展示。

| 字段 | 口径 |
|---|---|
| `user_id`、`anonymous_id` | 事件触发时的业务 ID、浏览器匿名 ID。未登录时无业务 ID。开启跨日识别时展示浏览器的随机访客 ID，关闭时展示会话 ID |
| `first_seen_at`、`visit_count`、`is_new_visitor`、`is_returning` | 跨日识别开启时，SDK 在本机估算首访时间和本次访问序号。统计期内的首访或上报首次访问事件的访问计为新访客，后续访问为回访。无法判定时显示未知 |
| `event_time`、`received_at` | 客户端触发时间和服务器接收时间，报表日期仍以服务器接收时间为准 |
| `page_title`、`previous_path` | 触发时页面标题和同站上一页面路径，路径不带查询参数和片段 |
| `timezone`、`viewport_width`、`viewport_height` | 访客时区及触发时浏览器可视区域尺寸 |
| `sdk_version`、`app_version`、`environment` | 采集脚本版本、业务应用版本、运行环境，后两项由集成方提供 |

## 路径与留存

- 在看板底部切换「转化漏斗」「用户路径探索」「留存分析」。后两个标签按需查询，沿用站点、日期和看板筛选。
- 路径探索按单次访问在报表时段内的连续页面和事件计数。默认沿访问量最高的非退出分支预览两步。选择某个节点后可继续探索，最多向前或向后 12 步，每列按访问量显示前 100 项。选择指定页面或事件作为锚点时，正向从首次出现开始，反向从最后一次出现开始。折叠目录将二级及更深路径归入一级目录，例如 `/tools/*`。
- 在「站点设置 → 域名与采集」开启「跨日识别」。默认关闭。旧的按日标识无法回填。启用后从首次有效采集开始统计，站点时区内同一访客每天只记一次回访。演示站的数据由 `node scripts/seed-demo.mjs` 模拟。
- 日期、渠道和筛选条件用于选出首次访问，回访可来自其他渠道，也可在所选日期之后。D7 指首次访问后的第 7 个自然日有访问的比例。观察到站点当地昨日，未满观察期的单元格用「·」显示，汇总分母仅包含已到观察日的首访访客。

## 访问回放

运行 `npm run migrate` 一次性迁移旧采集配置。将业务站点脚本更新到 `/sdk/tracker.js`，服务端爬虫中间件重新从 `/sdk/bots.mjs` 下载。公开上报地址统一为 `/api/v1/collect/*`。修改 SDK 源码后运行 `npm run sdk`，开发启动和生产构建会自动执行。

在「站点设置 → 访问回放」开启录制，默认按访问采样 10%，保留 14 天。服务端只对通过排除规则且命中采样的页面签发凭证。完整版内置录制代码，收到有效凭证后才启动录制，需要支持 CompressionStream。页面脚本策略需允许从统计域名加载脚本和发起请求。访问回放默认遮罩输入值、正文和 `.kognal-block` 元素。敏感区域请主动标记，敏感页面添加 `<meta name="kognal-replay" content="off">`，避免在路径、样式及属性中放入私密值。启用前请用测试数据检查本站回放。

回放压缩文件存放在单机卷 `replaydata`。直接运行时可指定可写的 `REPLAY_DATA_DIR`，开发默认 `.replays`，生产默认 `/var/lib/kognal/replays`。请为每个环境使用独立目录。每天以及服务启动时按站点时区清理，停用后历史回放仍可查看和删除。单页上限 4 MiB，每站每天 1 GiB。备份时请同时保留两库和卷。

回放集成测试使用同一组隔离测试库和文件目录，先迁移、创建测试管理员并启动服务，再运行 `TEST_REPLAY_URL=http://127.0.0.1:3000 TEST_ANALYTICS=1 npm test`。

## 采集与排除

在站点设置添加精确子域名，所有登记域名使用相同的脚本。站内引荐自动忽略。外部引荐按浏览器实际提供的 URL 记录，默认移除查询和片段，可配置要保留的查询键。首次来源默认关闭，启用后写入各自域名的第一方 localStorage。关闭后在浏览器下次加载脚本并获取配置时清除。跨域名、跨设备和清除本地存储后，首次来源可能变化。

页面浏览会记录主机、路径、标题、UTM、浏览器和系统主版本、屏幕尺寸与语言。页面路径、标题、引荐参数和事件属性应避免包含个人信息。SPA 换页、页面隐藏和离开时上报累计可见时间及最大滚动百分比，重复快照取最大值。点击热门页面卡片中的「页面分析」查看。404 页面使用 `<meta name="kognal-status" content="404">`，SPA 在切换到对应路径后调用 `window.kognal?.notFound()`。缺少标记时不会自动猜测 404。

默认按站点当地日期、IP 和 UA 做 HMAC 估算每日访客。启用跨日识别后，SDK 在第一方 localStorage 保存随机访客 ID。更换设备、清除存储或跨域名可能产生新 ID。停用后，脚本下次成功读取配置时清除长期标识。旧记录保留。SDK 4 使用新标识，升级前后同一浏览器可能计为两个访客。

同源标签页共享会话 ID，连续 30 分钟无有效活动后换新。会话入口来源固定。开启首次来源后，另存首次非直接来源和 30 天内最近一次非直接来源。直接访问保留原始口径。旧版 SDK 缺少会话信息时，服务端沿用其匿名会话 ID，旧指纹客户端按半小时估算。建议更新自托管的统计脚本。旧站点可将脚本地址改为 `/sdk/tracker.js?v=4` 或 `/sdk/tracker.lite.js?v=4`，避免从 CDN 读取旧缓存。

国家和城市数据来自 [DB-IP](https://db-ip.com)，按 IP 版本延迟加载离线库。打包的两个城市库合计约 128 MiB，缺少对应文件时退回国家库，未采到的地域不补造。存储与查询设计见[架构说明](./architecture.md)。

可按公网 IP、精确来源名称或引荐域名、精确路径或带末尾通配符的前缀（例如 `/admin*`）排除后续上报。IP 仅保存站点专属摘要，来源排除持续到当日访问超时。设置里的「忽略我的浏览器」和「恢复统计」需在对应站点打开，依赖该站脚本及本地存储。使用非标准端口时将链接的域名和端口改为实际地址并保留片段。

### 采集诊断与异常告警

升级时运行 `npm run migrate` 创建请求计数表，并更新采集脚本。「站点设置 → 采集诊断」每 30 秒刷新，显示近 24 小时请求成功率、失败状态码、已排除记录、有效 PV、回放首帧覆盖率和最近 50 种自定义事件的属性名。最近有效 PV 和对应 SDK 版本可追溯到 24 小时以前。回放按访问采样，覆盖率按页面计算，两者可能不同。

成功率按可识别站点的事件及回放 POST 请求中 HTTP 2xx 的比例计算。命中排除规则的请求也可能成功，排除量按记录计数。计数每 5 秒合并写入，服务中断或写入失败时可能少计。缺少站点标识的请求无法归属，包括旧 SDK 在请求体解析前就被限流的请求。

「站点设置 → 异常告警」默认关闭。启用后，流量分析看板显示提醒，连续异常只提醒一次，恢复且经过冷却时间后可重新触发。

- 可疑占比和机器人量按近 15 分钟的脚本 PV 判断。
- 自动检测每 15 分钟比较最近完整的 60 分钟与站点当地过去四周同一星期、同一时段的数据。至少两周有有效 PV，且这些周的同期平均 PV 达到最小样本量（默认 50）才提醒。
- 有效 PV 归零、降至同期均值的一半及以下或达到两倍时提醒。对至少两周有流量且均值达到最小样本量的来源，若当前 PV 归零，提示其中历史均值最高的一项。
- 当前访问数达到最小样本量且按同期转化率预计至少有 5 次转化访问时，任意目标转化率降至同期一半及以下会提醒。404 或前端错误分别达到 10 次且至少为同期均值的两倍时提醒。前端错误需先开启采集。

## 互动指标

- 一次访问中，前台聚焦累计至少 10 秒、浏览至少两个不同的页面 ID或完成转化目标，满足一项即算互动访问。普通事件仍计入事件报表。首次访问、首次打开、会话开始和计时事件（`first_visit`、`first_open`、`session_start`、`user_engagement`）即使设为目标也不单独构成互动。跳出率是未互动访问占全部访问的比例。
- 有互动访问、前台聚焦时长大于零或在统计期内首次访问的访客都算活跃访客，按访客标识去重。首次访问依据已识别的首次访问记录或站点上报的 `first_visit`、`first_open` 判定。
- 次均互动时长（API 字段 `duration`，单位为秒）等于已上报的前台聚焦总时长除以全部访问次数。聚焦期间定期上报，失焦、隐藏或离开时也会上报累计时间。缺少快照时不用事件间隔补算。持续增长的聚焦时长会延续访问，空闲 30 分钟后访问超时。
- 服务端按收到页面浏览和快照的时间校验时长，允许 5 秒上报延迟。超过该范围的异常时长会被忽略，保留此前有效的时长和本次滚动深度。
- 历史报表也按上述规则和当前转化目标重算。旧版 SDK 暂停计时期间未采集的时长无法补回。

## 看板时间与筛选

- 使用「细分」保存、修改、删除和套用本站的访问筛选，内置六组条件可复制。更改当前筛选不会改写原细分。复制网址会保留完整筛选条件。
- 直接打开无参数看板时按站点恢复本浏览器的偏好，显式网址参数优先。更多菜单可以关闭记忆或重置。

- 看板按站点时区计算。默认近 30 天含今天，周一为一周的第一天。左右箭头平移查看相邻时段，日历菜单可开启上一周期、同星期、去年同期或自选日期对比。前 3 种对比遇到今天时，只比较到相同的当地时间。自选周期按各自起点对齐，指标汇总分别覆盖各自的完整区间。
- 同一维度可以多选，等于或包含时命中任意一项即可，不等于或不包含时排除命中任意一项的访问。不同维度取交集。筛选热门页面会保留该次访问在统计时段内的其他页面和转化。点击条件可编辑，点击叉号可移除。
- 日期、对比、指标、图表粒度和筛选随网址保存。相对时间会随日期滚动，需要固定日期时选择自定义范围。右上角更多菜单可切换自动刷新和导出当前趋势 CSV。
- 点击在线人数或按 `R` 进入最近 30 分钟实时看板，默认每 10 秒刷新。顶部在线人数始终展示全站近 5 分钟的访客，实时看板另外展示筛选后的近 5 分钟访客。按 `T` 回到近 30 天，`C` 选择日期，`X` 切换对比。

## AI 推荐、AI 爬虫和流量质量

升级时先运行 `npm run migrate`，再重新构建并启动应用。Docker Compose 启动时会自动运行迁移。开发环境可用 `node scripts/seed-demo.mjs` 创建或补充 `demo.kognal.test` 的人工样本，包含模拟的验证结果。

- **全部**按浏览器访问统计，包含可疑与未知，排除已知机器人。**真人**仅展示推定真人。旧访问缺少判断依据时保留为未知。
- **AI 推荐**按首次页面的 UTM 来源或引荐域名归因，单独标记的广告和邮件优先。来源卡可选择转化目标，分母为对应平台的访问数。通过「访问身份」筛选推定真人。来源卡的「渠道」和「UTM」支持逐层筛选，包括来源、媒介、活动、关键词和内容。
- **流量质量**按全站脚本 PV 查看分布、可疑原因和机器人类型。浏览器报告自动化标记，或同一次访问在 10 秒内同一路径达到 8 PV、60 秒内达到 30 PV，会将整次访问标为可疑。没有点击、滚动或停留时间短不会单独触发。浏览器信号和引荐信息可能缺失或被伪造。
- **AI 爬虫**仅统计网站后端记录的 AI 请求，按平台、用途、UA、验证结果、路径和状态码组合筛选。质量与爬虫使用各自的统计范围，切回访问看板后仍保留原访客筛选。各视图均支持切换日期、对比和趋势 CSV。

### 网站后端接入

在「站点设置」下载 [Node 中间件](../scripts/kognal-bots.mjs)，生成密钥并存入被统计网站的后端环境变量 `KOGNAL_BOT_KEY`。密钥只显示一次，重新生成后需更新网站后端配置。以下示例适用于 Node.js 22+ 和 Express，将中间件注册在其他路由之前。

~~~js
import { kognalBots } from './kognal-bots.mjs'

app.use(kognalBots({
  origin: 'https://stats.example.com',
  host: 'www.example.com',
  key: process.env.KOGNAL_BOT_KEY,
  clientIP: req => req.ip,
}))
~~~

统计地址使用自己的 HTTPS 域名。host 必须与登记的站点主机一致，代理需保留 Host。经过反向代理时在 Express 中仅信任自己的代理并覆盖转发头。无法取得可靠客户端地址时省略 clientIP。该配置独立于统计应用的 TRUST_PROXY。

中间件启动时向 `POST /api/v1/collect/bots` 确认接入，之后只在识别到支持的 AI 请求时异步发送摘要。请求失败会在网站服务端输出警告。密钥仅由服务端持有，统计服务信任该网站上报的验证结果。原始 IP、完整 UA、URL 查询和片段不会随摘要发送。按站点和请求 ID 去重，服务端请求不产生访客或转化。

OpenAI 和 Perplexity 的网段按具体 UA 首次命中时拉取，每个进程缓存 24 小时，失败时标为未验证，5 分钟后再尝试。Anthropic 仅按 UA 声明归类。网段不符的请求单独展示。已接入表示曾成功连接，无法证明中间件当前仍在线。只安装浏览器脚本时仍可使用推荐和质量报表。

## 数据集成

升级时先用 Node.js 24 执行 `npm ci`、`npm run migrate`，再构建或启动应用。Compose 按上文启动即可。入口在「站点设置 → 数据集成」。Stats API 和 AI Skill 可独立使用。仅连接 Cloudflare 时只需第一项，连接 Google 需全部四项。

~~~dotenv
INTEGRATION_KEY=替换为_openssl_rand_-hex_32_生成的64位十六进制值
GOOGLE_CLIENT_ID=你的客户端ID
GOOGLE_CLIENT_SECRET=你的客户端密钥
GOOGLE_REDIRECT_URI=https://analytics.example.com/api/v1/google/callback
~~~

运行 `openssl rand -hex 32` 生成一次密钥，保存在服务端环境变量或本地 `.env` 中。修改后重启应用。Cloudflare 令牌和 Google 刷新令牌加密存于 PostgreSQL。将密钥与数据库分开备份，丢失密钥后需要重新连接。

升级前备份 PostgreSQL 并停掉旧版应用，再执行 `npm run migrate` 并启动新版本。迁移会将旧 Cloudflare、Search Console 绑定及加密凭据转到 `integration_connections`，替换旧连接表。旧库保留 `search_metrics` 存档，新库不创建该表。

在「设置 → 数据集成」分别添加 Cloudflare、Google Search Console 和 Google AdSense 账户。每个站点可以各选一个账户，多个站点可以复用同一账户。可用资源每天更新，也可以手动刷新。更换令牌或重新授权时，新凭据需能访问该账户已关联的全部资源。删除账户前需先解除关联。

- 「添加站点」根据域名匹配资源，可更改或跳过。通过「导入站点」可按账户和域名筛选，批量创建站点，已存在的域名自动跳过。
- 「匹配已有站点」只补充缺失的关联。升级前的单站配置继续有效，可在「站点设置 → 数据集成」切换到全局账户。

### Cloudflare

参照 [Cloudflare 只读授权](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token-auth/) 创建 API Token，授予 `Zone → Zone → Read` 和 `Zone → Analytics → Read`，仅开放需要接入的区域。添加账户后自动读取区域列表，并用第一个区域验证分析查询权限。子域名优先匹配最具体的区域。仅需连接单站时，仍可在站点设置输入 Zone ID 和分析读取令牌。

- 只读取站点主机名对应的 [GraphQL 客户端请求](https://developers.cloudflare.com/ai-crawl-control/reference/graphql-api/)。AI 爬虫使用与 Node 中间件相同的 UA 名单，标为未验证。连接期间看板只统计 Cloudflare，断开后恢复 Node 数据。
- 流量质量中的网站错误按客户端收到的 404、5xx 分别读取总数和前五个路径，包含机器人。结果可能采样。数据权限、历史范围或查询跨度受套餐限制，爬虫分组达到 10,000 条时提示缩短范围，避免展示截断统计。

### Google Search Console

在 Google Cloud 开启 Search Console API，按 [Web OAuth 指引](https://developers.google.com/identity/protocols/oauth2/web-server) 创建 Web 客户端，回调地址要与 `GOOGLE_REDIRECT_URI` 完全一致。通过该地址所属的域名登录 Kognal，在「设置 → 数据集成」为 Google 账户命名并授予 `webmasters.readonly`。站点可选择域名资源或 URL 前缀资源。父域名资源和带路径的 URL 前缀需手动选择。子域名使用父域名资源时按当前站点主机名筛选页面。

绑定后，看板、Stats API 和 ZIP 导出按所选日期直接查询 [Search Analytics API](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)。今天、昨天、最近 24 小时和最近 7 天使用 Google 小时数据，按小时起点归入站点时区的所选窗口。小时数据限最近 10 天，超出范围的滚动 24 小时会提示不可用。较长或较早的日期范围按美国太平洋日期查询。小时查询和含今天的查询缓存 10 分钟，其他历史查询缓存 6 小时。站点、关键词和页面分别查询，CTR 按总点击除以总曝光，小时排名按曝光加权。最新有数据的小时可能落后数小时，查询时间只表示 Kognal 获取报表的时间。

不再定时下载报表，也不读取旧的本地搜索存档。可查历史范围和明细数量受 Google 限制。同一资源更换账户保留旧存档，切换资源或断开会清除该连接的旧存档。如需撤回 Google 端授权，请在 Google 账号中操作。

看板使用当前日期范围，关键词和页面各列前 50 项。站内入口访问和达成任一目标的访问按站点时区统计，覆盖全部来源。仅对照本站、无查询参数和片段的页面路径。搜索卡片不应用访客筛选、日期对比、实时或滚动 24 小时。

### Google AdSense

在 Google Cloud 启用 AdSense Management API。沿用上面的 Google Web OAuth 客户端和回调地址，在「设置 → 数据集成 → Google AdSense」单独授权 `adsense.readonly`。在「站点设置 → 数据集成」选择账户和网站资源，确认绑定。支持父域资源，按站点主机名精确过滤，不合并其他子域或别名。批量导入和自动匹配不绑定 AdSense。

「流量分析 → 全部流量」的转化漏斗下方显示单站收益。卡片跟随看板日期和对比期，按 AdSense 账户时区、币种统计。点击预估收入、Page RPM、广告展示或广告 CTR 切换趋势。「对比流量」按相同主机和时区读取 Kognal 浏览量。收入为预估值，今天尚不完整，对比期按整日读取。访客筛选不影响卡片。最近 24 小时视图只展示 AdSense 账户时区的今日预估收入，不计作滚动 24 小时收入。实时视图不显示卡片。单站令牌可通过 Stats API 查询本站收益，账户只读和管理令牌可查询所有已关联站点的收益。公开分享和导出不包含收益。

[AdSense 报表](https://developers.google.com/adsense/management/reference/rest/v2/accounts.reports/generate)按需查询，含今天的结果缓存 10 分钟，历史结果缓存 1 小时。页面、国家和设备切换时单独请求。[热门页面](https://support.google.com/adsense/answer/11988478)只覆盖近 30 天内符合展示门槛的内容页，按主机过滤并去除查询参数后合并相同路径，明细合计可能低于本站收入。无本地收益表或后台收益同步任务。

### AI 排查接口

沿用 Stats API 的 Bearer 令牌和限流。升级前检查已发放的账户令牌。**所有账户只读及管理令牌均可查询绑定凭证可见的第三方数据，启用 SQL 后还可读取所有站点的原始行，包括用户 ID、事件属性和回放元数据。** 仅向可信内部人员发放。单站令牌仅能额外读取本站诊断摘要和连接状态。诊断事件样本、会话时间线、锚点和版本对比均需要账户令牌，即使未开启 SQL 也可读取。

SQL 和 Schema 默认关闭。在服务端单独生成随机密码（如 `openssl rand -hex 32`），保存为 `CLICKHOUSE_QUERY_PASSWORD`，给迁移和应用进程配置相同值。运行 `npm run migrate` 后重启服务，Compose 部署按上方流程重新构建并启动。迁移账号需要创建用户和授权权限。迁移会重新创建专用的 `kognal_query_<CLICKHOUSE_DB>` 用户，仅授予当前数据库的 SELECT，禁止写入和外部数据源。此名称留给应用使用。移除变量并重启可关闭 API，撤销数据库账户需另行删除该专用用户。

| 路径（相对 /api/v1） | 调用方式 |
| --- | --- |
| `diagnostics`、`connections` | GET，传 `siteId` |
| `schema`、`schema/:table` | GET |
| `sql` | POST，传 `sql` 和可选的 `siteId`、`period`、`from`、`to` |
| `connections/gsc/sitemaps`、`connections/cf/schema`、`connections/adsense/metadata` | GET，传 `siteId` |
| `connections/gsc/query`、`connections/gsc/inspect`、`connections/adsense/report` | POST，传 `siteId`、`params` 和可选的 `scope` |
| `connections/cf/graphql` | POST，传 `siteId`、`query`、可选的 `variables` 和日期范围 |

`GET /api/v1/schema` 列出表和视图，`GET /api/v1/schema/page_signals` 等单表接口返回列名、类型、默认表达式和注释。查询 Web Vitals 时优先用 `page_vitals_latest`，按 `site_id`、`event_date` 和 `page_time` 过滤。详见 [SQL 示例](../skills/kognal/references/sql.md)。

GET 用查询参数，POST 用 JSON，站点使用 UUID。请求体上限 64 KiB。SQL 最多返回 10,000 行，限 256 MiB 查询内存、1 GiB 扫描量、2 个并发查询。单次 SQL 或上游请求限时 30 秒，响应超过 16 MiB 返回错误。详见 [Skill](../skills/kognal/SKILL.md)。在两套隔离库中配置查询密码、执行迁移后，可用 `TEST_ANALYTICS=1 node --test tests/query-api.test.mjs` 验证。

### Stats API

在「数据集成」创建本站只读令牌，可设置到期时间、查看最后使用和撤销。明文仅在创建后显示一次，数据库只保存摘要。如需跨站查询，可在「设置 → 账户 API 令牌」创建账户只读令牌。在客户端环境中设置 `KOGNAL_URL` 和 `KOGNAL_TOKEN`，外网使用 HTTPS。先列出授权站点，再用返回的站点 ID 请求报表。

~~~sh
curl -sS -H "Authorization: Bearer $KOGNAL_TOKEN" "$KOGNAL_URL/api/v1/stats"
curl -sS -H "Authorization: Bearer $KOGNAL_TOKEN" -H 'Content-Type: application/json' \
  "$KOGNAL_URL/api/v1/stats" -d '{
    "siteId": "替换为站点UUID",
    "report": "ranking", "dimension": "path",
    "period": "30d", "compare": "previous", "page": 1, "limit": 50,
    "filters": {
      "source": {"op": "is", "values": ["Google", "ChatGPT"]},
      "country": {"op": "is_not", "values": ["US"]},
      "path": {"op": "contains", "values": ["/blog/"]}
    }
  }'
~~~

| report | 返回内容与参数 |
|---|---|
| overview / trend | 概览 / 时间序列，支持 `view` 为 all、human、ai |
| ranking / events / conversions | 排行需指定 `dimension`，事件与转化按名称或目标汇总 |
| funnel / journeys / retention | 可通过 `funnel` 指定漏斗 ID，省略时使用按名称排序的第一个。路径返回默认起点的正向探索，留存关闭时返回 `enabled: false` |
| ai / bots / quality | AI 推荐与来源 / 爬虫 / 流量质量。爬虫用 `machine` 对象筛选，例如 `{"platform":"OpenAI"}`。爬虫和质量不接受访问筛选 |
| search | 已接入的搜索表现，未选择资源返回 `data: null`。支持近期小时汇总及按日查询，不接受实时视图和访问筛选 |
| adsense | 按授权站点的主机名精确查询。`tab` 支持 trend（默认）、traffic（站内流量对照）、page、country、device。24h 仅返回账户今日趋势，不支持偏移、对比或明细 |
| cloudflare | 单站边缘请求，`tab` 支持 overview（默认）、bots、cache、errors、top、paths。paths 可用 `agent` 指定爬虫 |
| segments / funnels | 细分与漏斗列表，排除含用户 ID 条件的细分 |
| performance | 默认返回 Web Vitals 的汇总、趋势和时间标签。可传 `vital` 选择 LCP、INP、CLS、FCP 或 TTFB。指定 `dimension` 为 path、device、browser 或 country 时只返回排行，按较差样本数降序，每项指标独立分页。支持筛选和日期对比 |
| errors / heatmaps | 错误分组和热力图统计，仅返回汇总数据 |
| replays | 按入口路径分页汇总有录像的访问数和总时长（毫秒），`minDuration` 按秒筛选访问 |

日期与[看板参数](../src/model.ts)一致。默认近 30 天。同时传入 `from`、`to` 时可省略 `period: "custom"`，同时传入 `compareFrom`、`compareTo` 时可省略 `compare: "custom"`。日期不全或与预设周期冲突会返回 400。`month` 和 `year` 仍可用单独的 `from` 定位年月。支持 `interval` 和 `matchDay`。结果含 `current` 和可选的 `comparison`。排行、事件、转化、AI 推荐来源和搜索明细支持分页，`page` 从 1 开始，`limit` 默认 50、最大 500。参数错误返回 400，令牌失效返回 401，跨站返回 403。接口不提供原始事件、单次访问明细、回放内容、用户 ID 维度或设置操作。

### Kognal Skill 和管理 API

升级服务前运行 `npm run migrate`。在账户菜单打开「设置 → 账户 API 令牌」，可创建、设置到期时间、查看最近使用时间和撤销。账户只读令牌可访问当前和未来所有站点的统计、基础配置及分析规则。管理令牌还可创建站点、修改基础采集和回放配置、管理目标、漏斗与细分。单站令牌限本站报表、采集诊断和连接状态。账户令牌还可查询已绑定的第三方资源，并在启用 SQL 后读取跨站原始数据。

[Skill](../skills/kognal/SKILL.md) 位于 `skills/kognal`。在仓库根目录执行以下命令，将独立副本安装到全局目录。更新时重新执行这组复制命令即可，已有配置会保留。

~~~sh
mkdir -p ~/.agents/skills
if [ -L ~/.agents/skills/kognal ]; then
  unlink ~/.agents/skills/kognal
fi
cp -R skills/kognal ~/.agents/skills/
~~~

客户端只需 Python 3.9+ 标准库。首次配置时运行 `init`，按提示输入根地址和令牌。

~~~sh
python3 ~/.agents/skills/kognal/scripts/config.py init
python3 ~/.agents/skills/kognal/scripts/config.py test
python3 ~/.agents/skills/kognal/scripts/kognal.py sites list
python3 ~/.agents/skills/kognal/scripts/kognal.py events list --site example.com --key-only
python3 ~/.agents/skills/kognal/scripts/kognal.py stats events --site example.com --period 7d
python3 ~/.agents/skills/kognal/scripts/kognal.py stats overview --site example.com --period 7d --compare previous
python3 ~/.agents/skills/kognal/scripts/kognal.py stats search --site example.com --period 24h
python3 ~/.agents/skills/kognal/scripts/kognal.py stats adsense --site example.com --period 7d --tab traffic --compare previous
python3 ~/.agents/skills/kognal/scripts/kognal.py stats cloudflare --site example.com --period 7d --tab paths --agent GPTBot
python3 ~/.agents/skills/kognal/scripts/kognal.py stats performance --site example.com --period 7d --compare previous
python3 ~/.agents/skills/kognal/scripts/kognal.py stats performance --site example.com --period 7d --vital LCP --dimension path
~~~

配置保存在 `~/.config/kognal/config.json`，也可直接设置 `KOGNAL_URL` 和 `KOGNAL_TOKEN`。详见[命令参考](../skills/kognal/references/api.md)和[分析指引](../skills/kognal/references/analysis.md)。

管理接口沿用 Bearer 鉴权，路径中的站点和规则 ID 均为 UUID。请求体使用 JSON。

| 接口 | 操作 |
|---|---|
| `/api/v1/sites` | GET 列出授权站点，POST 传 host 和 timezone 添加站点 |
| `/api/v1/sites/:siteId` | GET 获取基础配置、回放设置和 publicKey，PATCH 按字段修改，如 `{"replay":{"enabled":true,"sampleRate":0.1},"performance":true,"heatmaps":true}` |
| `/api/v1/sites/:siteId/events` | GET 获取事件管理列表及星标配置。POST 传 `{"name":"signup_success","keyEvent":true}` 加星，传 `false` 取消星标 |
| `/api/v1/sites/:siteId/:kind` | kind 为 goals、funnels 或 segments。GET 列表，POST 传 label 和对应定义创建规则 |
| `/api/v1/sites/:siteId/:kind/:id` | PUT 完整替换规则，DELETE 删除规则 |

事件管理列表需要账户只读或管理令牌，修改星标需要管理令牌。使用 `events list`、`events mark` 和 `events unmark` 的示例见[事件管理](../skills/kognal/references/api.md#事件管理)。单站令牌可以使用 `stats events` 查询指定周期的统计。

回放设置使用嵌套的 `replay` 对象，未传入的字段保留原值。使用 `python3 ~/.agents/skills/kognal/scripts/kognal.py sites update example.com --replay true` 开启录制。采样率、保留天数、遮罩和排除路径见[回放参数](../skills/kognal/references/api.md#访问回放)。

### AI Skill 与 Python CLI

面向具备终端能力的 AI Agent，直接使用仓库内的 [Kognal Skill](../skills/kognal/SKILL.md) 与 Python 3.9+ CLI：

~~~sh
python3 skills/kognal/scripts/config.py init
python3 skills/kognal/scripts/kognal.py project init --site example.com --environment production
python3 skills/kognal/scripts/kognal.py stats overview --period 7d --compare previous
~~~

完整命令覆盖标准报表 `stats`、只读 `sql` / `schema`、埋点自检 `diagnostics`、会话行为剧本 `sessions`、变更锚点 `annotations`、版本健康对比 `releases`、错误状态管理 `errors` 以及第三方原生查询 `connection`，详见[命令参考](../skills/kognal/references/api.md)。

在隔离数据库和对应的运行中应用上，用 `TEST_ANALYTICS=1 TEST_STATS_URL=http://127.0.0.1:3000 node --test tests/integrations.test.mjs tests/kognal.test.mjs tests/agent-features.test.mjs` 检查报表分页、权限、按需查询和 Python CLI。Cloudflare 和 Google 使用模拟响应，真实账号需单独验证。

## 完整导出与只读分享

先安装依赖并运行 `npm run migrate`，再升级应用。新增的 `report_shares` 在 PostgreSQL 中保存分享权限，`page_signals` 在 ClickHouse 中保存页面诊断数据。

- 在「流量分析 → 更多选项」选择「完整报表 ZIP」。原来的趋势 CSV 仍可单独下载。压缩包内的说明表记录查询条件、统计时区、粒度、当前与对比日期。各 CSV 使用 UTF-8，兼容中文、引号和换行，可能被表格程序当作公式的文本会加单引号。
- 完整导出包含概览、趋势、排行、页面、事件、目标、漏斗、AI 推荐、爬虫、质量，以及已连接的按日搜索表现。访问排行不受看板 500 条限制，排除用户 ID。选中漏斗时仅导出该漏斗。机器请求单独使用机器筛选，流量质量和搜索表现不应用访问筛选。Cloudflare 沿用上游查询限制。导出在服务端内存中生成，大站点可分时段下载。
- 在同一菜单选择「只读分享」，填写名称，勾选可见报表。先在看板设置访问筛选，创建时默认锁定这些条件。可设密码及按管理员本地时间填写的到期时间。已有链接可以复制、查看或撤销。
- 公开页 `/share/$shareId` 不加载管理员账号。免密链接持有人均可访问。密码校验通过后浏览器获得仅限该分享查询的一小时凭据。访客可切换时间并追加筛选。来源、页面和事件各展示前 100 项。分享不提供设置、原始事件、访客 ID、导出、错误、热力图和录像。撤销或过期后新请求立即失效，已打开的页面每 30 秒重新校验。

## 浏览器 SDK 与性能分析

升级先执行 `npm run migrate`，再构建并发布。迁移会增加 ClickHouse 性能列，并合并旧站点的采集配置。**原先开启性能数据或前端错误任一项的站点，升级后会同时采集两项。** 两项都关闭的站点保持关闭。历史数据保留。

请同步更新站点上的采集脚本，独立的录制脚本已移除。若需立即切换，可在脚本地址后加 `?v=3` 并刷新 CDN 缓存。每个页面只安装一个版本。两版共用站点公钥、`data-api`、用户标识与 `window.kognal` 接口。采集诊断显示最近有效浏览的 SDK 版本和类型。

新站安装页和站点设置的「安装与采集」根据所选功能生成代码。仅流量分析时显示 Lite，勾选「性能分析」「热力图」「访问回放」中的任意一项就显示完整版。勾选和取消会自动保存到站点。已安装 Lite 的站点需替换脚本才能使用新增功能。

- `/sdk/tracker.js` 为完整版，内置性能分析（性能数据和前端错误）、热力图和回放。旧站安装地址不变。各功能按开关启动，回放未命中采样时仍下载整包。
- `/sdk/tracker.lite.js` 仅包含流量分析所需的浏览、来源、留存、用户识别、事件、时长、滚动百分比和 404 标记。可用 `sites snippet example.com --lite` 获取代码。需要诊断或回放时改回完整版。
- 「性能分析」同时控制性能数据和前端错误，新站默认关闭。管理 API 使用 `performance`，CLI 使用 `--performance true` 或 `--performance false`。原配置字段 `errors` 和参数 `--errors` 已移除。开启后刷新使用完整版的网页开始采集，无历史回填。旧 `/sites/$siteId/errors` 链接保留原筛选并跳转至「性能分析 → 前端错误」。
- 升级时先运行 `npm run migrate` 创建 `inp_target` 列和 `page_vitals_latest` 视图，再部署服务和新版完整 SDK。旧记录的控件归因留空，异常拆解在查询时过滤。
- 可为控件添加 `data-kognal-target="checkout.submit"`，INP 归因记录为 `data:checkout.submit`。仅使用固定业务标签（英文字母开头，最多 64 个字母、数字、点、下划线或连字符），不要放入用户标识或动态值。未标注时仅识别链接、按钮、summary 和部分交互角色。输入控件、可编辑区域及回放屏蔽区域不记录控件归因。热力图的 `target` 保持原有含义。
- 按文档首次页面的浏览时间和路径统计 LCP、INP、CLS、FCP、TTFB，记录 LCP 和 INP 的各阶段耗时。性能上报不包含 DOM、元素选择器或资源 URL。遵循站点和回放排除规则，诊断记录最多保留 90 天。SPA 后续交互和布局偏移归到首次加载。前进后退缓存恢复不另计新加载。
- 进入排除路径后，即使返回公开页面，本次文档也会停止上报性能数据。离页时若首个 PV 仍在请求中，SDK 会将原 PV 和性能快照一起发送，服务端按事件 ID 去重。若合并请求超过 16 KiB，或还有未经确认的 SPA 路径，SDK 会跳过这次离页快照。
- 按每次加载的最新完整快照分别计算各指标 P75、良好率和样本数。浏览器不支持或无交互导致的缺失不补零。按较差样本数排前 100 项，点击维度值可筛选。存在对应录像时可从最近的较差样本的页面录像起点播放。性能和错误共享日期与筛选。

## 前端错误与热力图

升级前执行 `npm run migrate`，新增 PostgreSQL 表 `error_issue_states` 和 ClickHouse 列 `page_signals.stack`、`page_signals.target`。在「站点设置 → 安装与采集」开启「性能分析」即可采集前端错误。热力图单独开启。新站的性能分析和热力图默认关闭，加载新版 SDK 并刷新被统计页后生效。访问回放按原有开关和采样率独立运行。

- 「前端错误」按异常类型、摘要、脚本路径和行列分组。默认只显示待处理问题，每页 20 组。可按次数、影响访问、影响访客或出现时间排序。搜索匹配错误摘要、脚本路径和栈帧函数名，用空格分隔的词需同时命中一条记录。统计和详情沿用筛选范围，柱图将所选时间分为 24 段。访客按现有访客标识去重，未启用跨日识别时同一人可能被重复计数。
- 选择问题后可检查最近 50 条记录的调用栈、浏览器、设备、应用版本和运行环境，或定位回放。标记已解决会覆盖该站点此问题已有的所有记录，出现时间更新的同类异常会自动回到待处理。忽略只隐藏待处理列表中的问题，后续记录仍可在已忽略中查看，可手动重新打开。
- 新版 SDK 每个页面最多发送 20 条异常，每条最多 8 个 HTTP(S) 栈帧，只保留函数名、脚本路径和行列号。未上传原始调用栈，未做 Source Map 还原。旧记录及部分跨域异常可能没有栈帧。SDK 和服务端移除查询串并遮盖常见敏感值，无法保证识别所有业务信息，请勿将个人信息写入异常消息或脚本路径。
- 「热力图」按主机和路径聚合，可按设备筛选。点击热力按整页宽高的 1% 分组，每页最多记录 100 次。热力颜色表示邻近点的密度，点击锁定的是最近采样点的计数。滚动深度按视口底部到达的位置统计，每次页面浏览只取最大值。
- 有匹配录像时，热力图使用所选时间和筛选条件下最近一次回放的首个页面快照，沿用录制时的脱敏设置。也可以选择本地整页 PNG、JPEG 或 WebP 截图，只在当前浏览器中使用。没有底图时仍可查看坐标和深度。页面改版、动态内容、固定定位和不同设备布局可能导致热点偏移。
- 「元素点击」按按钮、链接和折叠项的类型及 DOM 层级序号统计前 100 项，占比按全部点击计算。采集端不发送元素名称、ID、链接地址或截图。仅在回放快照中匹配到元素时显示标记和快照中已有的文字。本地图片无法用于结构匹配。旧记录仍可查看坐标和深度。
- 两者沿用站点排除规则、回放排除路径和 `kognal-replay=off` 标记。点击采集还跳过输入控件、可编辑元素和回放屏蔽区域。诊断记录独立于访问事件，保留期 90 天，不改变浏览量、转化或访问时长。
- 对应时段已有可播放录像时，错误记录、热点、元素和滚动区间可定位到相关页面和时间，回放轨迹也会标出前端错误。删除回放后仍保留诊断统计。

完整回归使用隔离的 PostgreSQL、ClickHouse 和录像目录。服务启动后令 `TEST_REPLAY_URL` 和 `TEST_STATS_URL` 指向同一个测试实例，运行 `TEST_ANALYTICS=1 TEST_REPLAY_URL=http://127.0.0.1:3000 TEST_STATS_URL=http://127.0.0.1:3000 npm test`。
