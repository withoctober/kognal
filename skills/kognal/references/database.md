# ClickHouse 数据表

先用 `python3 scripts/kognal.py schema` 和 `schema 表名` 查看实时列定义、别名、分区和 TTL。配置项在 PostgreSQL，站点、事件和规则映射用管理命令读取。

| 表               | 粒度                                                | event_date 对应的 UTC 时间列          |
| ---------------- | --------------------------------------------------- | ------------------------------------- |
| pageviews        | 每次浏览一行                                        | timestamp                             |
| events           | 每次事件一行，手动事件加 NOT automatic              | timestamp                             |
| page_engagements | 页面累计快照，按页面取最大 visible_ms 和 scroll_pct | page_time                             |
| page_signals     | 每次性能、错误或热力图信号                          | vitals 用 page_time，其他用 timestamp |
| replay_chunks    | 一个回放分片的元数据                                | page_time                             |
| bot_requests     | 一次爬虫请求                                        | timestamp                             |

另有视图 `page_vitals_latest`，每个页面加载保留按 `(vital_seq, event_id)` 取出的最新完整快照。查询视图无需 FINAL 或二次去重。按 `page_time` 过滤，缺失的指标为 NULL，CLS 等于 0 是有效样本。

表格中后三张是 ReplacingMergeTree，精确去重时使用 `FROM page_signals FINAL` 等写法。前三张保留重复上报。页面关联用 `(site_id, page_id)`，访问分组用 `(site_id, session_id)`。先聚合事件和快照再关联，避免行数相乘。跨站汇总保留站点键和时区。
