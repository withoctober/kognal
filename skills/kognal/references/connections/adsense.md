# AdSense

```sh
python3 scripts/kognal.py connection adsense metadata --site example.com
python3 scripts/kognal.py connection adsense report --site example.com --json '{"startDate":"2026-01-01","endDate":"2026-01-07","dimensions":["DATE","COUNTRY_CODE"],"metrics":["ESTIMATED_EARNINGS","PAGE_VIEWS","PAGE_VIEWS_RPM"]}' --output revenue.json
```

也可用 --file params.json。metadata 返回绑定资源、时区、常用字段及限制，币种从当日预估收入报表头读取。默认追加 DOMAIN_CODE==主机，与 filters 按 AND 合并。仅在需要全账户时传 --scope account。检查 meta.appliedFilters、currency、timezone 和 data.warnings。数据不完整时查看 totalMatchedRows，按日期分片；字段冲突时先减少维度。PAGE_URL 只查最近 30 天。整期 RPM 用预估收入乘 1000 除以广告页面浏览量，和站内 PV 分开报告。
