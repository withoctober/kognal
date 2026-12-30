# Cloudflare Analytics

先用 `python3 scripts/kognal.py connection cf schema --site example.com` 读取 data.data.viewer.zones[0].settings.httpRequestsAdaptiveGroups 的 maxDuration（秒）、maxPageSize、notOlderThan 和 availableFields。字段不可用或时间跨度过大时按返回值调整。

将下面内容保存为 errors.graphql。只读令牌的实际可见范围取决于 Cloudflare 授权，必须在查询中使用注入的 zoneTag 和 hosts，并限制 requestSource。

```graphql
query Errors($zoneTag: string!, $hosts: [string!], $start: Time!, $end: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequestsAdaptiveGroups(
        limit: 100
        orderBy: [count_DESC]
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
          clientRequestHTTPHost_in: $hosts
          edgeResponseStatus_geq: 500
          edgeResponseStatus_lt: 600
        }
      ) {
        count
        dimensions {
          clientRequestPath
          edgeResponseStatus
        }
      }
    }
  }
}
```

```sh
python3 scripts/kognal.py connection cf graphql --site example.com --file errors.graphql --period yesterday --output errors.json
```

也可用 `--variables vars.json` 传入 UTC 时间字符串 start 和 end。服务端覆盖 zoneTag 和 hosts，提供 period 或日期时另覆盖 start 和 end。跨越单次上限时用以下 Python 分片。按 [Python](../python.md) 配置导入路径。

```python
from datetime import datetime, timedelta, timezone
from pathlib import Path
from client import Kognal

cf = Kognal(site="example.com").connection.cf
settings = cf.schema()["data"]["data"]["viewer"]["zones"][0]["settings"]
seconds = settings["httpRequestsAdaptiveGroups"]["maxDuration"]
query = Path("errors.graphql").read_text()
start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=2)
end = start + timedelta(days=2)
while start < end:
    stop = min(start + timedelta(seconds=seconds), end) if seconds else end
    fmt = "%Y-%m-%dT%H:%M:%SZ"
    part = cf.graphql(query, {"start": start.strftime(fmt), "end": stop.strftime(fmt)})
    print(start, part["data"]["data"]["viewer"]["zones"][0]["httpRequestsAdaptiveGroups"])
    start = stop
```

每片只取前 100 组，保留采样提示。按路径检查缺失分组时缩小范围重查。边缘请求数与浏览量分开报告。
