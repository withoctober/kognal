# Search Console

```sh
python3 scripts/kognal.py connection gsc query --site example.com --json '{"startDate":"2026-01-01","endDate":"2026-01-07","dimensions":["query","page"],"rowLimit":1000,"startRow":0}' --output search.json
python3 scripts/kognal.py connection gsc inspect --site example.com --url https://example.com/tools/
python3 scripts/kognal.py connection gsc sitemaps --site example.com
```

用 --file params.json 替换 --json。参数沿用 [Search Analytics](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)。子域绑定父域时默认追加 page 正则和 byPage，检查 meta.appliedFilters。仅在需要整个资源时加 --scope property。Sitemap 按绑定资源列出。

按 meta.nextStartRow 续查，单页最多 25,000 行，搜索词明细可能缺失，另查无维度总量。检查 data.metadata、数据状态和太平洋日期。字段错误先核对维度与聚合方式。索引检查请求体使用 params.inspectionUrl，每站每日 2,000 次额度，优先检查重点页面。
