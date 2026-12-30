# 命令参考

以下命令在 Skill 目录执行。用 `python3 scripts/kognal.py <组> <动作> --help` 查参数，报表统一用 `stats --help`。

## 配置

```sh
python3 scripts/config.py init
python3 scripts/config.py show
python3 scripts/config.py test
python3 scripts/config.py set-default example.com
python3 scripts/config.py logout
```

配置文件位于 `~/.config/kognal/config.json`，权限为 600。只用 HTTPS 根地址，本机可用 HTTP。环境变量优先，切换服务器时同时设置 URL 和令牌。logout 只删除本地配置，环境变量和服务端令牌仍有效。

## 站点

```sh
python3 scripts/kognal.py sites create example.com --timezone Asia/Shanghai
python3 scripts/kognal.py sites get example.com
python3 scripts/kognal.py sites snippet example.com
python3 scripts/kognal.py sites snippet example.com --lite
python3 scripts/kognal.py sites update example.com --performance true
python3 scripts/kognal.py sites update example.com --outbound true --form false
python3 scripts/kognal.py sites update example.com --hosts '["www.example.com"]' --excluded-referrers '["accounts.google.com","checkout.stripe.com"]' --property-mode allowlist --keys '["plan"]' --query-keys '["ref"]'
python3 scripts/kognal.py sites update example.com --property-mode blocklist --blocked-keys '["email","token"]'
python3 scripts/kognal.py sites update example.com --property-mode auto
python3 scripts/kognal.py sites bind example.com
python3 scripts/kognal.py sites bind example.com --providers '["cloudflare","google"]' --replace
```

重复创建同一主域名会返回已有站点并保留原时区。布尔开关包括 outbound、download、form、first、retention、performance、heatmaps。performance 同时控制性能数据和前端错误。hosts 只允许本站子域名。excludedReferrers 排除第三方登录或支付回调域名（保留访问但忽略该引荐来源）。propertyMode 控制公共和事件属性采集。auto 默认接收所有合法属性，allowlist 只接收 keys 中的属性，blocklist 排除 blockedKeys 中的属性。单独修改名单不会切换模式。数组传 JSON，传空数组清空。`sites bind` 需要账户管理令牌，从已授权的全局集成账户中自动匹配唯一候选资源并绑定（Cloudflare / GSC / AdSense）。本站只读令牌可执行 sites list 和本站所有 stats 查询，详情、代码及管理规则列表需账户令牌。

### 选择 SDK

安装页会按勾选的功能自动选择脚本。CLI 默认生成完整版，按以下规则选命令。

| `sites get` 的结果 | 命令 | 脚本 |
|---|---|---|
| `analytics.performance`、`analytics.heatmaps`、`replay.enabled` 全部关闭，且仅需流量分析 | `sites snippet example.com --lite` | `/sdk/tracker.lite.js` |
| 以上任一功能开启 | `sites snippet example.com` | `/sdk/tracker.js` |

生成代码不会修改站点开关。已接入 Lite 时，开启任一额外功能后要替换原脚本，避免同时加载两个版本。`--performance false` 会同时关闭性能数据和前端错误，已有数据仍可按保留期查询。

## 访问回放

`sites get` 读取账户有权查看的站点配置，`sites update` 需要账户管理令牌。若返回中缺少 `replay` 字段，请先确认服务端已部署支持回放设置的管理 API。

```sh
python3 scripts/kognal.py sites get example.com
python3 scripts/kognal.py sites update example.com --replay true --replay-mask-all-inputs true --replay-mask-all-text false
python3 scripts/kognal.py sites update example.com --replay-sample-rate 0.1 --replay-retention-days 14 --replay-max-duration-min 30
python3 scripts/kognal.py sites update example.com --replay-mask-all-inputs true --replay-mask-all-text false --replay-block-selector '.kognal-block' --replay-exclude-paths '["/private/*"]'
python3 scripts/kognal.py sites get example.com
python3 scripts/kognal.py stats replays --site example.com --period 7d
```

只执行符合需求的更新命令。可在同一条命令中加 `--performance true --heatmaps true`。用 `--replay false` 停止录制，已有回放仍受保留期约束。

**默认脱敏规范**：仅遮罩敏感信息（`--replay-mask-all-inputs true` 自动遮罩所有输入框/文本框 + 前端用 `.kognal-block` 精准包裹上传媒体预览、生成结果、登录/表单/支付/个人资料等局部 `<div>` 容器），默认设为 `--replay-mask-all-text false` 保持公开界面文案清晰可见；不要把 `.kognal-block` 套在整个工作区外层。仅在页面正文以私有内容为主且无法局部标记时才开启 `--replay-mask-all-text true`。

| 参数 | 站点 API 的 replay 字段 | 取值 |
|---|---|---|
| `--replay` | enabled | true 或 false |
| `--replay-sample-rate` | sampleRate | 0.01–1，1 表示 100% |
| `--replay-retention-days` | retentionDays | 1–90 天，整数 |
| `--replay-max-duration-min` | maxDurationMin | 5–120 分钟，整数 |
| `--replay-mask-all-inputs` | maskAllInputs | 是否遮罩输入值 |
| `--replay-mask-all-text` | maskAllText | 是否遮罩页面文字 |
| `--replay-block-selector` | blockSelector | CSS 选择器，默认 `.kognal-block` |
| `--replay-exclude-paths` | excludePaths | 以 / 开头的路径数组，末尾 * 表示前缀匹配 |

排除路径也影响性能数据、前端错误与热力图采集。传入数组会整体替换，先读取原值再合并，传 `[]` 清空。缩短保留期会影响已有回放的清理时间。

## 事件管理

| 需求 | 网页入口 | 命令或范围 |
|---|---|---|
| 某段时间的事件表现 | 流量分析 → 事件 | `stats events`，支持日期、对比、筛选和分页 |
| 核对刚接入的自定义事件 | 站点设置 → 采集诊断 | 近 24 小时，按最近上报排序，最多 50 种，每 30 秒刷新 |
| 全部留存事件和关键事件配置 | 站点设置 → 事件管理 | `events list`，包含自定义和自动采集事件，排除爬虫，无日期和 50 种限制 |

```sh
python3 scripts/kognal.py events list --site example.com
python3 scripts/kognal.py events list --site example.com --keyword signup
python3 scripts/kognal.py events list --site example.com --key-only
python3 scripts/kognal.py stats events --site example.com --period 7d --filters '{"event_name":"signup_success"}'
```

`events list` 需要账户只读或管理令牌。返回的 `events` 按最近上报时间降序排列，每项包含事件名 `name`、属性名数组 `keys`、累计次数 `hits` 和最近接收时间 `latest`（Unix 毫秒，按站点时区展示）。已加星的事件还返回 `goal.id`、`goal.label`、`goal.value`。有配置但没有留存记录的事件仍会列出，次数和时间戳均为 0，时间显示为「—」。`--keyword` 对名称和属性名做不区分大小写的子串搜索，可与 `--key-only` 组合。

### 设置与取消关键事件

写入需要账户管理令牌。先用 `events list` 查找事件，逐字核对 `name` 和已有目标。按用户意图选择下面的一条命令，写入后再用 `events list --key-only` 核实。

```sh
python3 scripts/kognal.py events mark --site example.com --name signup_success
python3 scripts/kognal.py events unmark --site example.com --name signup_success --yes
```

星标只对应本站 `kind=event`、`value` 精确匹配事件名且 `props={}` 的目标。标记时可以预先配置尚未上报的事件，重复标记会保留已有目标的 ID 和名称。只有明确要求取消星标时才用 `unmark --yes`，它删除该目标，保留原始事件、页面目标和带属性条件的目标。两种操作都按新规则重算历史报表。若用户要求仅统计某个属性值，例如付费版注册，使用[带条件的目标](#管理目标漏斗与细分)。

这些命令依赖服务端 `/api/v1/sites/:siteId/events`。旧版服务尚未支持时，可用 `goals list` 核对已有目标，按时间范围用 `stats events` 查统计。不要把空报表当作未配置，也不要用 `goals create` 重复覆盖同名目标的自定义名称。

## 报表

```sh
python3 scripts/kognal.py stats trend --site example.com --period 30d --interval day --compare weekday
python3 scripts/kognal.py stats ranking --site example.com --dimension entry_path --filters '{"source":{"op":"is","values":["Google","ChatGPT"]}}' --page 1 --limit 50
python3 scripts/kognal.py stats conversions --site example.com --period custom --from 2026-04-01 --to 2026-04-30
python3 scripts/kognal.py stats bots --site example.com --machine '{"platform":"OpenAI"}'
```

| 报表 | 用法 |
| --- | --- |
| overview、trend | 总量与序列，可传 --view all、human 或 ai |
| ranking | 必填 --dimension，常用 source、channel、entry_path、path、exit_path、country、device、campaign、utm_medium、referrer_host、not_found、goal |
| events、conversions | 分别查询事件与目标汇总。关键事件配置见[事件管理](#事件管理) |
| funnels、segments | 已保存漏斗和细分。将细分 conditions 原样传给 --filters |
| funnel | 用 --funnel 指定 UUID，省略时返回按名称排序的首个漏斗。--funnel-scope visitor 或 visit，--funnel-mode closed 或 open，--funnel-strict true 要求步骤紧邻。默认按访客、封闭、非严格统计 |
| journeys | --anchor、--reverse true、--fold true、--trail JSON 数组 |
| retention | --granularity day、week 或 month，默认 day。enabled 为 false 表示未开启 |
| ai | AI 推荐来源和趋势，不能传 --view human |
| bots、quality | 爬虫请求和流量质量，均不支持访问筛选。仅 bots 支持 --machine |
| search | GSC 总量、查询词和页面，支持 24h |
| adsense | 查询授权站点的预估收益。--tab 选 trend、traffic、page、country、device |
| cloudflare | --tab 选 overview、bots、cache、errors、top、paths，抓取路径支持 --agent |
| performance | 默认查 Web Vitals 汇总和趋势。可传 --vital 指定单项，传 --dimension 切换为排行 |
| errors | --keyword、--issue-state active/resolved/ignored/all、--issue-order occurrences/latest/first/visits/visitors、--selected |
| heatmaps | 可传 --selected 页面 key 获取热区 |
| replays | 按入口汇总，--min-duration 单位为秒，返回总时长为毫秒 |

- 同时传 `--from` 和 `--to` 可省略 `--period custom`，同时传 `--compare-from` 和 `--compare-to` 可省略 `--compare custom`。日期不全或与其他周期冲突会报错。`--period month` 和 `--period year` 允许单独传 `--from` 定位年月。核对返回的实际起止日期。
- --period 默认 30d，支持 today、yesterday、24h、realtime、7d、28d、30d、90d、91d、week、lastWeek、month、lastMonth、year、6mo、12mo、all、custom。--interval 支持 minute、hour、day、week、month。--offset 仅对 24h 生效，负数按天回移。
- --compare 支持 previous、weekday、yoy、custom 和 off。--match-day true 可将 previous 或 yoy 对齐到相同星期几。custom 需同时提供 --compare-from 和 --compare-to。errors、heatmaps、replays 用两次独立查询比较。
- --filters 支持简写 `'{"source":"Google"}'` 或带 op 和 values 的条件。op 支持 is、is_not、contains、not_contains。不同维度取交集。使用返回的原始标签和目标 UUID。不可使用 user_id。
- 排行、事件、转化、AI 来源、搜索明细和回放汇总可分页。--page 从 1 开始，--limit 默认 50，最大 500。对比时两期分别排序，按标签或 ID 匹配。仅查前几页时注明覆盖范围。

### 单站集成报表

每次选择一个站点。都支持日期和对比期，不接受访问筛选、human/ai 视图、--machine 或 --dimension。单独检查 `current` 和 `comparison`。先读每期的 `error` 和 `data.error`，无错误且 `data: null` 表示站点未绑定可查询的资源。授权失效为 `revoked`，查询失败为 `failed`，日期超出可用范围为 `rangeUnavailable`。按需请求，避免反复拉取。

#### Search Console

```sh
python3 scripts/kognal.py stats search --site example.com --period 24h --compare previous
python3 scripts/kognal.py stats search --site example.com --period 7d --page 2 --limit 50
```

- 不支持 realtime。位于最近 10 个太平洋日期内且不超过 7 天的窗口按小时查询，按小时起点汇总站点时区的窗口，先汇总再分页。其他日期按美国太平洋时间查询。滚动 24 小时超出小时范围返回 `data.error=hourlyUnavailable`。
- `current.timezone` 与 `comparison.timezone` 可能不同。各期的 `data` 含 property、hourly、totals、queries、pages、partial。through 是最近有记录的小时起点，fetchedAt 是报表获取时间，均为 Unix 毫秒。按日查询 through 为空。小时及含今天的查询缓存 10 分钟，其他历史查询缓存 6 小时。

#### AdSense

```sh
python3 scripts/kognal.py stats adsense --site example.com --period today
python3 scripts/kognal.py stats adsense --site example.com --period 7d --tab traffic --compare previous
python3 scripts/kognal.py stats adsense --site example.com --period 30d --tab page --limit 20
python3 scripts/kognal.py stats adsense --site example.com --period yesterday --tab country
python3 scripts/kognal.py stats adsense --site example.com --period 7d --tab device
```

- 单站令牌仅可查本站收益，跨站返回 403。账户只读或管理令牌可查所有已关联站点的收益。仅统计选定站点的主机名。默认 trend，`data.totals` 为整期汇总，`data.items` 按自然日返回，label 是日期，`data.days` 列出报表日期。traffic 另含按日期索引的 `data.traffic`，使用相同主机与账户时区统计 Kognal 页面浏览量。
- 以 `data.timezone`、`data.currency`、`data.from`、`data.to` 为准。today 使用 AdSense 账户当天。24h 只返回今日趋势，标记 `requestedPeriod=24h`、`period=today`，不接受对比、日期偏移或明细。不支持 realtime。今天的结果可能滞后，缓存 10 分钟，历史结果缓存 1 小时。
- page、country、device 返回 `data.rows`，按预估收入降序分页，只有 label、revenue、views、rpm。页面只覆盖最近 30 天内满足展示要求的记录，相同路径合并。partial 表示结果存在截断、日期裁剪或上游警告。

#### Cloudflare

```sh
python3 scripts/kognal.py stats cloudflare --site example.com --period 7d --compare previous
python3 scripts/kognal.py stats cloudflare --site example.com --period 24h --tab errors
python3 scripts/kognal.py stats cloudflare --site example.com --period 7d --tab paths --agent GPTBot --limit 20
```

- 默认 overview 返回 `data.totals`、`data.bots` 和 `data.cache`。明细用 bots 查 AI 爬虫、cache 查缓存状态、errors 查错误路径及 HTTP 状态码、top 查热门请求、paths 查 AI 抓取路径。仅 paths 支持 --agent，使用 bots 中的精确爬虫名。明细按请求数降序，在 `data.rows` 中分页。
- `capped` 表示来源可能截断。套餐不提供的指标可能为 null 或缺失，爬虫路径不可用时返回 unsupported。日期范围过大时缩短查询窗口。只看站点采集的爬虫或对比采集来源时用 `stats bots`。

### Web Vitals

```sh
python3 scripts/kognal.py stats performance --site example.com --period 7d --compare previous
python3 scripts/kognal.py stats performance --site example.com --vital INP --period 24h --interval hour
python3 scripts/kognal.py stats performance --site example.com --vital LCP --dimension path --period 7d --limit 10
python3 scripts/kognal.py stats performance --site example.com --vital LCP --dimension device --period 7d --filters '{"path":"/pricing"}'
python3 scripts/kognal.py stats errors --site example.com --period 7d --issue-state active
```

- `--vital` 可选 LCP、INP、CLS、FCP、TTFB，省略时返回全部有样本的指标。支持时间对比和访问筛选。每期独立读取 `current` 或 `comparison`。
- 不传 `--dimension` 时，`summary` 是整期汇总，`trend` 按时间分桶。用 `labels[bucket]` 读取时间。无样本的桶没有记录。LCP 的 `parts` 依次为首字节等待、资源加载延迟、资源下载、元素渲染延迟，INP 依次为输入延迟、处理时长、呈现延迟。各项是平均毫秒数，缺失时数组为空。INP 拆解仅统计三个非负耗时之和不超过 60000 毫秒且与 INP 相差不超过 8 毫秒的样本。无效拆解不参与阶段均值，INP 主指标仍计入样本和 P75。
- 传 `--dimension path|device|browser|country` 时只返回排行 `rows`。每项指标分别按较差样本数、总样本数降序分页。页面用 `domain` 和 `label`（路径）共同识别，其他维度读 `label`。结果只含汇总，不提供访问 ID 或回放内容。
- `metric` 为指标名，`p75` 为第 75 百分位，`samples`、`good`、`poor` 分别为总样本数、良好样本数、较差样本数。阈值和判断方法见[性能诊断](analysis.md#性能诊断)。

## 管理目标、漏斗与细分

```sh
python3 scripts/kognal.py goals list --site example.com
python3 scripts/kognal.py goals create --site example.com --label 注册 --kind event --value signup --props '{"plan":"pro"}'
python3 scripts/kognal.py funnels create --site example.com --label 注册流程 --steps '[{"kind":"pageview","value":"/pricing"},{"kind":"event","value":"signup"}]'
python3 scripts/kognal.py segments create --site example.com --label Google --conditions '{"source":"Google"}'
```

三组命令都有 list、create、update、delete。更新时将 create 替换为 `update <UUID>` 并提供完整定义。删除用 `delete <UUID> --site example.com --yes`。通过 list 核实结果。

目标和漏斗步骤的 kind 为 pageview 或 event。页面路径以 / 开头且不能附带属性。事件可用 props 匹配属性。目标按类型、值和属性去重，同定义再次创建会更新名称。漏斗需要 2 至 8 步。细分使用非空访问筛选，含 user_id 的规则不会通过 API 读取或改写。

## 项目绑定（.kognal.json）

```sh
python3 scripts/kognal.py project show
python3 scripts/kognal.py project init --site example.com --environment production
```

`.kognal.json` 仅保存非敏感项目绑定信息（`site`、`environment` 等），CLI 会从当前目录向上自动查找并忽略其中的 `url`/`token`。

## 单站 API 令牌管理

```sh
python3 scripts/kognal.py tokens list --site example.com
python3 scripts/kognal.py tokens create --site example.com --name github-ci --scope annotations
python3 scripts/kognal.py tokens create --site example.com --name readonly-bot --scope site --expires 2027-01-01T00:00:00Z
python3 scripts/kognal.py tokens revoke <UUID> --site example.com --yes
```

仅账户管理令牌可调用，仅管理当前站点的单站令牌（`site` 为单站只读，`annotations` 仅可读取和创建本站变更锚点，适用于 CI/CD）。`create` 返回的明文 `token` 仅显示一次，请勿打印到日志或聊天中。

## 错误状态管理

```sh
python3 scripts/kognal.py errors resolve 123456789 --site example.com
python3 scripts/kognal.py errors ignore 123456789 --site example.com
python3 scripts/kognal.py errors reopen 123456789 --site example.com
```

`issue_key` 取自 `stats errors`。需要账户管理令牌；在配置了 `.kognal.json` 的目录中可省略 `--site`。标记 `resolved` 后若线上再次收到同错误会自动重新激活。

## 会话行为剧本（Session Timeline）

```sh
python3 scripts/kognal.py sessions list --site example.com --period 7d --issue-key 123456789 --has-replay true --limit 10
python3 scripts/kognal.py sessions timeline <visit_id> --site example.com
python3 scripts/kognal.py sessions timeline <visit_id> --site example.com --no-replay --output timeline.json
```

需要账户只读或管理令牌。`sessions list` 支持 `--period`/`--from`/`--to`、`--issue-key`、`--path`、`--event`、`--environment`、`--app-version`、`--has-replay true|false`（省略时包含两者）、`--limit`。`sessions timeline` 按时间合并页面浏览、自定义事件、前端报错、Web Vitals 及回放交互摘要（点击、狂点 `rage_click`、脱敏输入、滚动、视口变更），同时返回结构化 `timeline` 和紧凑逐行文本 `transcript`。

## 变更锚点与版本对比

```sh
python3 scripts/kognal.py annotations list --site example.com --category release
python3 scripts/kognal.py annotations create --site example.com --title "Release v2.0" --category release --app-version 2.0.0 --commit abc1234 --environment production
python3 scripts/kognal.py annotations update <UUID> --site example.com --title "Release v2.0 hotfix"
python3 scripts/kognal.py annotations delete <UUID> --site example.com --yes
python3 scripts/kognal.py releases list --site example.com --period 30d --environment production
python3 scripts/kognal.py releases compare --site example.com --from-version 1.9.0 --to-version 2.0.0 --period 7d
```

- `annotations` 支持类别 `release`、`experiment`、`marketing`、`seo`、`incident`、`other`；Web UI 趋势图与 `stats trend` 会自动附带同期锚点（带单一 `environment` 精确筛选时同步过滤）。读取锚点可使用账户令牌或本站「发版锚点（CI）」令牌；创建锚点支持账户管理令牌或本站「发版锚点（CI）」令牌（`update`/`delete` 仅限账户管理令牌）。`update` 仅修改传入字段，`create` 在未传 `--environment` 时会继承 `.kognal.json` 中的 `environment`。
- `releases list` 与 `releases compare` 需要账户只读或管理令牌；`compare` 返回两版本的流量、Web Vitals（P75 与较差占比）、新报错/已解决报错/回归报错、关键事件转化率变化、关联锚点及小样本 `warnings`。指定 `--environment` 时只匹配同一环境的锚点。
