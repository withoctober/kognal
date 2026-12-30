# 采集诊断

```sh
python3 scripts/kognal.py diagnostics --site example.com
python3 scripts/kognal.py diagnostics --site example.com --event signup_success --environment production --minutes 15
python3 scripts/kognal.py connection list --site example.com
```

lastPage 是最近非机器人浏览的毫秒时间，sdk 和 variant 标明版本及 Lite 或 Full。counts 按端点和状态码汇总近 24 小时请求和排除量，events 最多列 50 个最近自定义事件及属性键。pv 和 recorded 对照采样率 sampling，null 表示关闭回放。performance、cloud、search、adsense 表示配置或绑定，授权有效性用实际查询验证。

埋点验收时重点看新增的三个字段：
- `propertyPolicy`：当前站点的属性采集模式（`auto` / `allowlist` / `blocklist`）及名单。
- `recentEvents`：近 `--minutes` 分钟（默认 15，最大 1440）内最多 20 条最近事件样本，含 `name`、`path`、`appVersion`、`environment` 和解析后的 `props`，支持 `--event` 与 `--environment` 过滤。需要账户只读或管理令牌，单站令牌返回空数组。
- `drops`：进程内按分钟汇总近 24 小时的事件丢弃（`ip_excluded`、`automatic_disabled`、`path_excluded`、`visitor_or_source_excluded`、`signal_disabled`、`host_not_allowed`）与属性丢弃（`invalid_key`、`not_in_allowlist`、`in_blocklist`、`automatic_key_disallowed`、`value_too_long`、`invalid_value_type`）计数与最近时间，仅记键名与原因，不存属性值。新版 SDK 每条消息最多附带 50 个丢弃项，属性名不合法时省略原名，消息过大时优先省略丢弃项。

无上报时先看最近页面和请求错误，再对照边缘流量。历史异常需指定当期范围。连接的 actions 受令牌权限限制。NOT_CONNECTED 表示未绑定，AUTH_EXPIRED 需核对授权，429 需降低频率。上游原生结果在 data，meta.truncated 为 null 表示完整性未知。分页和重试由调用方执行。查询超时默认 60 秒，可传 --timeout 秒数。
