# 对照看板

- 默认概览从 pageviews 排除 `bot_category != ''`。PV 数行，UV 按 visitor_id 去重，访问按 session_id 去重。概览直接使用存储的访客键。分组 UV 和每日 UV 均不可直接相加。
- 访问来源看 source、channel、entry_path，首次来源看 first_source。单页路径用 path。看板对访问做筛选，直接筛行可能丢掉同一次访问中的其他页面和转化。
- 前台活跃至少 10 秒、至少两个不同页面或命中关键目标，任一满足即互动。其余访问计入跳出。目标转化率使用 converted / baseVisits，分母为零时不可计算。按规则对账用 stats conversions。
- 日期以站点时区计算，结束时间不含在窗口内。GSC 按太平洋日期，AdSense 默认按账户日期。明确各自截止时刻，跨日对比优先完整自然日。
