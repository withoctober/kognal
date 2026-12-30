# 只读 SQL

以下命令在 Skill 目录执行。支持单条查询、文件或标准输入，末尾可带分号和注释。移除 FORMAT，CSV 由 CLI 生成。

```sh
python3 scripts/kognal.py sql 'SHOW TABLES'
python3 scripts/kognal.py sql --site example.com --period lastWeek <<'SQL'
SELECT entry_path, country, device, count() AS pv,
       uniqExact(visitor_id) AS uv, uniqExact(session_id) AS visits
FROM pageviews
WHERE site_id = {site_id:UUID}
  AND event_date BETWEEN {start_date:Date} AND {end_date:Date}
  AND event_ms >= {start_ms:Int64} AND event_ms < {end_ms:Int64}
  AND bot_category = ''
GROUP BY entry_path, country, device
ORDER BY visits DESC
SQL
python3 scripts/kognal.py sql --site example.com --period custom --from 2026-01-01 --to 2026-01-07 --file analysis.sql --format csv --output rows.csv
```

- 指定站点或使用已保存的默认站点后可绑定 `{site_id:UUID}`、`{host:String}`。跨站或按 UTC 查询时可加 `--no-site`（或在 Python 中传 `site=None` / `Kognal(site=False)`）省略站点绑定，按 `site_id` 分组。站点和日期条件均须显式写入 SQL。
- 默认 30d，支持 stats 的 period，all 需要站点。`{timezone:String}` 为计算时区。日期分区包含首尾，结束日期按 end 减一毫秒取 UTC 日期。精确过滤 timestamp 或 page_time 可用 `{start:DateTime64(3, 'UTC')}` 和 `{end:DateTime64(3, 'UTC')}`。
- JSON 含 columns、rows 和 meta.params、elapsedMs、rowCount、truncated。超过 10,000 行时截断，分片或聚合后重查。超出 JavaScript 安全范围的整数以字符串返回。CSV 仅含列头和数据，疑似公式文本加单引号，原始值请用 JSON。建议搭配 --output 核对截断。超 16 MiB 缩小范围，SQL_DISABLED 需管理员配置独立查询账号。
- 事件分析先查 events list，按版本和 `JSONExtractString(props,'error_code')` 分组。判断先后顺序时比较事件时间，窗口内未出现下载不能证明后续没有下载。

## 慢交互归因

先运行 `python3 scripts/kognal.py schema page_vitals_latest` 核对视图列定义。以下查询按页面和控件统计 INP，保留缺少归因的样本。

```sh
python3 scripts/kognal.py sql --site example.com --from 2026-01-01 --to 2026-01-07 <<'SQL'
SELECT path, inp_target, count() AS samples,
       quantileExact(0.75)(vital_inp) AS inp_p75,
       avgForEach(inp_parts) AS mean_parts
FROM page_vitals_latest
WHERE site_id = {site_id:UUID}
  AND event_date BETWEEN {start_date:Date} AND {end_date:Date}
  AND page_time >= {start:DateTime64(3, 'UTC')} AND page_time < {end:DateTime64(3, 'UTC')}
  AND bot_category = '' AND isNotNull(vital_inp)
GROUP BY path, inp_target
ORDER BY inp_p75 DESC
LIMIT 50
SQL
```

`inp_target` 为空表示无归因。优先看 `data:` 开头的站点自定义标签，`button` 等通用标签可能对应多个控件。SPA 路径归属首次加载。不要用热力图的 `target` 或时间相近的点击代替 INP 归因。
