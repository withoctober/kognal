# Python 分析

在 Skill 目录下执行 `PYTHONPATH="$PWD/scripts" python3 /path/to/analysis.py`。Python 3.9+ 标准库即可。复用 config.py 的本地配置或环境变量。失败时捕获 `config.APIError`，检查其 detail 字典的 status、source、code、error 和 details。

```python
from client import Kognal

k = Kognal(site="example.com", timeout=60)
print(k.connection.list(), k.diagnostics())
print(k.schema("pageviews"))
window = {"period": "custom", "from": "2026-01-01", "to": "2026-01-07"}
print(k.stats("overview", compare="previous", **window)["current"]["totals"])
traffic = k.sql("""
    SELECT entry_path, uniqExact(session_id) AS visits
    FROM pageviews WHERE site_id={site_id:UUID}
      AND event_date BETWEEN {start_date:Date} AND {end_date:Date}
      AND event_ms >= {start_ms:Int64} AND event_ms < {end_ms:Int64}
      AND bot_category='' AND source='Google'
    GROUP BY entry_path ORDER BY visits DESC
""", **window)
if traffic["meta"]["truncated"]:
    raise ValueError("请按目录或时间分片重查")
search = k.connection.gsc.query(startDate=window["from"], endDate=window["to"],
                                dimensions=["page", "query"], rowLimit=1000)
print(len(traffic["rows"]), search["meta"])
```

对照 [GSC](connections/gsc.md) 的时区与分页，按主机和路径对齐搜索 URL 与入口页。跨站或按 UTC 执行 SQL 时传 `k.sql(query, site=None)` 或使用 `Kognal(site=False)`。调用 `k.connection.gsc.inspect(url)`、`k.connection.gsc.sitemaps()` 检查索引。调用 `k.connection.cf.graphql(query, variables)` 查边缘请求，分片见 [Cloudflare](connections/cloudflare.md)。需要收益分析时先看 `k.connection.adsense.metadata()`，再用 `k.connection.adsense.report(dateRange="YESTERDAY", metrics=["ESTIMATED_EARNINGS"])`。
