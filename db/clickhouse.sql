-- 五张浏览器表保存相同的归因、地域与设备维度。回放仅存分片元数据。
-- 页面以 (site_id, page_id) 关联。会话以 (site_id, session_id) 分组。
-- 时间统一为 UTC 毫秒精度。timestamp 经服务端按 received_at 夹逼后写入，避免客户端时钟漂移产生异常分区或破坏 TTL。
-- 今天、昨天由站点时区换算为 UTC 半开区间，查询同时过滤 site_id、event_date 和精确时间。
-- 第一阶段不做跨请求/跨实例强幂等（应用层可加短周期内存 LRU 拦截瞬时重试）。普通 MergeTree 允许重复行。
-- ReplacingMergeTree 仅合并分区内排序键完全相同的版本。重试须保留原始时间和业务键。
-- 压缩策略：时间列使用 Delta+ZSTD(1)，唯一随机 event_id 使用 NONE，其余列使用 ZSTD(1)；跳数索引粒度统一为 4。
-- 在小内存（1~2 GiB）ClickHouse 上执行历史回填时，需按月分区拆分并限制 max_insert_block_size，避免宽表多分区并发写缓冲触发 OOM。
-- 以下各表独立定义，便于逐表审阅和按需调整。



-- 1. 页面浏览。每次浏览一行，page_id 同时是页面浏览事件的 ID。
CREATE TABLE IF NOT EXISTS pageviews
(
    -- 访客、会话和页面。user_id 为业务账号，未登录时留空。
    site_id UUID CODEC(ZSTD(1)),
    visitor_id UUID CODEC(ZSTD(1)),
    visit_id String ALIAS toString(session_id),
    session_id UUID CODEC(ZSTD(1)),
    page_id UUID CODEC(ZSTD(1)),
    user_id String DEFAULT '' CODEC(ZSTD(1)),

    -- timestamp 为经服务端夹逼后的业务发生时间。received_at 为服务端接收时间。
    event_ms Int64 ALIAS toUnixTimestamp64Milli(timestamp),
    timestamp DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    received_at DateTime64(3, 'UTC') DEFAULT now64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    event_date Date MATERIALIZED toDate(timestamp, 'UTC'),
    local_date Date CODEC(Delta, ZSTD(1)),

    -- 页面
    host LowCardinality(String) CODEC(ZSTD(1)),
    path String CODEC(ZSTD(1)),

    -- 本次访问的入口和来源。直接访问不被历史来源覆盖。
    entry_path String CODEC(ZSTD(1)),
    referrer_host LowCardinality(String) CODEC(ZSTD(1)),
    referrer_url String CODEC(ZSTD(1)),
    source LowCardinality(String) CODEC(ZSTD(1)),
    channel LowCardinality(String) CODEC(ZSTD(1)),
    utm_source LowCardinality(String) CODEC(ZSTD(1)),
    utm_medium LowCardinality(String) CODEC(ZSTD(1)),
    utm_campaign String CODEC(ZSTD(1)),
    utm_term String CODEC(ZSTD(1)),
    utm_content String CODEC(ZSTD(1)),
    click_source LowCardinality(String) CODEC(ZSTD(1)),

    -- 首次有效来源和最近 30 天的非直接来源。未启用或无记录时留空。
    first_source LowCardinality(String) CODEC(ZSTD(1)),
    first_channel LowCardinality(String) CODEC(ZSTD(1)),
    first_medium LowCardinality(String) CODEC(ZSTD(1)),
    first_campaign String CODEC(ZSTD(1)),
    last_source LowCardinality(String) CODEC(ZSTD(1)),
    last_channel LowCardinality(String) CODEC(ZSTD(1)),
    last_medium LowCardinality(String) CODEC(ZSTD(1)),
    last_campaign String CODEC(ZSTD(1)),

    -- 地域和设备按请求采集时的 IP 与 UA 实时解析写入
    country LowCardinality(String) CODEC(ZSTD(1)),
    region LowCardinality(String) CODEC(ZSTD(1)),
    city LowCardinality(String) CODEC(ZSTD(1)),
    device LowCardinality(String) CODEC(ZSTD(1)),
    browser LowCardinality(String) CODEC(ZSTD(1)),
    browser_version LowCardinality(String) CODEC(ZSTD(1)),
    os LowCardinality(String) CODEC(ZSTD(1)),
    os_version LowCardinality(String) CODEC(ZSTD(1)),
    language LowCardinality(String) CODEC(ZSTD(1)),
    screen_width UInt16 CODEC(ZSTD(1)),
    screen_height UInt16 CODEC(ZSTD(1)),
    timezone LowCardinality(String) CODEC(ZSTD(1)),

    -- 流量质量
    identity_type LowCardinality(String) CODEC(ZSTD(1)),
    bot_category LowCardinality(String) CODEC(ZSTD(1)),
    quality_reason LowCardinality(String) CODEC(ZSTD(1)),

    -- 页面与事件上下文
    -- first_seen_at / visit_count 在开启跨日识别时由 SDK 本地存储估算；未开启时为 NULL / 0。
    session_seq UInt32 CODEC(ZSTD(1)),
    previous_path String CODEC(ZSTD(1)),
    title String CODEC(ZSTD(1)),
    viewport_width UInt16 CODEC(ZSTD(1)),
    viewport_height UInt16 CODEC(ZSTD(1)),
    sdk_version LowCardinality(String) CODEC(ZSTD(1)),
    sdk_variant LowCardinality(String) CODEC(ZSTD(1)),
    app_version LowCardinality(String) CODEC(ZSTD(1)),
    environment LowCardinality(String) CODEC(ZSTD(1)),
    context String DEFAULT '{}' CODEC(ZSTD(1)),
    common_props String DEFAULT '{}' CODEC(ZSTD(1)),
    props String DEFAULT '{}' CODEC(ZSTD(1)),
    status Nullable(UInt16) CODEC(ZSTD(1)),
    first_seen_at Nullable(DateTime64(3, 'UTC')) CODEC(ZSTD(1)),
    visit_count UInt32 CODEC(ZSTD(1)),
    retain UInt8 CODEC(ZSTD(1)),

    INDEX page_idx page_id TYPE bloom_filter(0.01) GRANULARITY 4,
    INDEX session_idx session_id TYPE bloom_filter(0.01) GRANULARITY 4,
    INDEX visitor_idx visitor_id TYPE bloom_filter(0.01) GRANULARITY 4
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, timestamp, page_id)
SETTINGS index_granularity = 8192;

-- 2. 自定义事件与自动事件。automatic 为 1 表示自动采集。
CREATE TABLE IF NOT EXISTS events
(
    -- 访客、会话和页面。user_id 为业务账号，未登录时留空。
    site_id UUID CODEC(ZSTD(1)),
    visitor_id UUID CODEC(ZSTD(1)),
    visit_id String ALIAS toString(session_id),
    session_id UUID CODEC(ZSTD(1)),
    page_id UUID CODEC(ZSTD(1)),
    user_id String DEFAULT '' CODEC(ZSTD(1)),

    -- timestamp 为经服务端夹逼后的业务发生时间。received_at 为服务端接收时间。
    event_ms Int64 ALIAS toUnixTimestamp64Milli(timestamp),
    timestamp DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    received_at DateTime64(3, 'UTC') DEFAULT now64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    event_date Date MATERIALIZED toDate(timestamp, 'UTC'),
    local_date Date CODEC(Delta, ZSTD(1)),

    -- 页面
    host LowCardinality(String) CODEC(ZSTD(1)),
    path String CODEC(ZSTD(1)),

    -- 本次访问的入口和来源。直接访问不被历史来源覆盖。
    entry_path String CODEC(ZSTD(1)),
    referrer_host LowCardinality(String) CODEC(ZSTD(1)),
    referrer_url String CODEC(ZSTD(1)),
    source LowCardinality(String) CODEC(ZSTD(1)),
    channel LowCardinality(String) CODEC(ZSTD(1)),
    utm_source LowCardinality(String) CODEC(ZSTD(1)),
    utm_medium LowCardinality(String) CODEC(ZSTD(1)),
    utm_campaign String CODEC(ZSTD(1)),
    utm_term String CODEC(ZSTD(1)),
    utm_content String CODEC(ZSTD(1)),
    click_source LowCardinality(String) CODEC(ZSTD(1)),

    -- 首次有效来源和最近 30 天的非直接来源。未启用或无记录时留空。
    first_source LowCardinality(String) CODEC(ZSTD(1)),
    first_channel LowCardinality(String) CODEC(ZSTD(1)),
    first_medium LowCardinality(String) CODEC(ZSTD(1)),
    first_campaign String CODEC(ZSTD(1)),
    last_source LowCardinality(String) CODEC(ZSTD(1)),
    last_channel LowCardinality(String) CODEC(ZSTD(1)),
    last_medium LowCardinality(String) CODEC(ZSTD(1)),
    last_campaign String CODEC(ZSTD(1)),

    -- 地域和设备按请求采集时的 IP 与 UA 实时解析写入
    country LowCardinality(String) CODEC(ZSTD(1)),
    region LowCardinality(String) CODEC(ZSTD(1)),
    city LowCardinality(String) CODEC(ZSTD(1)),
    device LowCardinality(String) CODEC(ZSTD(1)),
    browser LowCardinality(String) CODEC(ZSTD(1)),
    browser_version LowCardinality(String) CODEC(ZSTD(1)),
    os LowCardinality(String) CODEC(ZSTD(1)),
    os_version LowCardinality(String) CODEC(ZSTD(1)),
    language LowCardinality(String) CODEC(ZSTD(1)),
    screen_width UInt16 CODEC(ZSTD(1)),
    screen_height UInt16 CODEC(ZSTD(1)),
    timezone LowCardinality(String) CODEC(ZSTD(1)),

    -- 流量质量
    identity_type LowCardinality(String) CODEC(ZSTD(1)),
    bot_category LowCardinality(String) CODEC(ZSTD(1)),
    quality_reason LowCardinality(String) CODEC(ZSTD(1)),

    -- 事件属性存放在 props，事件价值沿用 props.value 的口径。
    event_id UUID CODEC(NONE),
    name LowCardinality(String) CODEC(ZSTD(1)),
    automatic UInt8 CODEC(ZSTD(1)),

    -- 页面与事件上下文
    session_seq UInt32 CODEC(ZSTD(1)),
    previous_path String CODEC(ZSTD(1)),
    title String CODEC(ZSTD(1)),
    viewport_width UInt16 CODEC(ZSTD(1)),
    viewport_height UInt16 CODEC(ZSTD(1)),
    sdk_version LowCardinality(String) CODEC(ZSTD(1)),
    sdk_variant LowCardinality(String) CODEC(ZSTD(1)),
    app_version LowCardinality(String) CODEC(ZSTD(1)),
    environment LowCardinality(String) CODEC(ZSTD(1)),
    context String DEFAULT '{}' CODEC(ZSTD(1)),
    common_props String DEFAULT '{}' CODEC(ZSTD(1)),
    props String DEFAULT '{}' CODEC(ZSTD(1)),

    first_seen_at Nullable(DateTime64(3, 'UTC')) CODEC(Delta, ZSTD(1)),
    visit_count UInt32 CODEC(ZSTD(1)),
    retain UInt8 CODEC(ZSTD(1)),

    INDEX page_idx page_id TYPE bloom_filter(0.01) GRANULARITY 4,
    INDEX session_idx session_id TYPE bloom_filter(0.01) GRANULARITY 4,
    INDEX visitor_idx visitor_id TYPE bloom_filter(0.01) GRANULARITY 4
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, name, timestamp, event_id)
SETTINGS index_granularity = 8192;

-- 3. 页面互动。累计快照按页面打开时间归属，按页取最大有效时长和滚动深度。
CREATE TABLE IF NOT EXISTS page_engagements
(
    -- 访客、会话和页面。user_id 为业务账号，未登录时留空。
    site_id UUID CODEC(ZSTD(1)),
    visitor_id UUID CODEC(ZSTD(1)),
    visit_id String ALIAS toString(session_id),
    session_id UUID CODEC(ZSTD(1)),
    page_id UUID CODEC(ZSTD(1)),
    user_id String DEFAULT '' CODEC(ZSTD(1)),

    -- timestamp 是快照时间，page_time 是该页面的打开时间。
    event_ms Int64 ALIAS toUnixTimestamp64Milli(timestamp),
    timestamp DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    received_at DateTime64(3, 'UTC') DEFAULT now64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    page_time DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    event_date Date MATERIALIZED toDate(page_time, 'UTC'),
    local_date Date CODEC(Delta, ZSTD(1)),

    -- 页面
    host LowCardinality(String) CODEC(ZSTD(1)),
    path String CODEC(ZSTD(1)),

    -- 本次访问的入口和来源。直接访问不被历史来源覆盖。
    entry_path String CODEC(ZSTD(1)),
    referrer_host LowCardinality(String) CODEC(ZSTD(1)),
    referrer_url String CODEC(ZSTD(1)),
    source LowCardinality(String) CODEC(ZSTD(1)),
    channel LowCardinality(String) CODEC(ZSTD(1)),
    utm_source LowCardinality(String) CODEC(ZSTD(1)),
    utm_medium LowCardinality(String) CODEC(ZSTD(1)),
    utm_campaign String CODEC(ZSTD(1)),
    utm_term String CODEC(ZSTD(1)),
    utm_content String CODEC(ZSTD(1)),
    click_source LowCardinality(String) CODEC(ZSTD(1)),

    -- 首次有效来源和最近 30 天的非直接来源。未启用或无记录时留空。
    first_source LowCardinality(String) CODEC(ZSTD(1)),
    first_channel LowCardinality(String) CODEC(ZSTD(1)),
    first_medium LowCardinality(String) CODEC(ZSTD(1)),
    first_campaign String CODEC(ZSTD(1)),
    last_source LowCardinality(String) CODEC(ZSTD(1)),
    last_channel LowCardinality(String) CODEC(ZSTD(1)),
    last_medium LowCardinality(String) CODEC(ZSTD(1)),
    last_campaign String CODEC(ZSTD(1)),

    -- 地域和设备按请求采集时的 IP 与 UA 实时解析写入
    country LowCardinality(String) CODEC(ZSTD(1)),
    region LowCardinality(String) CODEC(ZSTD(1)),
    city LowCardinality(String) CODEC(ZSTD(1)),
    device LowCardinality(String) CODEC(ZSTD(1)),
    browser LowCardinality(String) CODEC(ZSTD(1)),
    browser_version LowCardinality(String) CODEC(ZSTD(1)),
    os LowCardinality(String) CODEC(ZSTD(1)),
    os_version LowCardinality(String) CODEC(ZSTD(1)),
    language LowCardinality(String) CODEC(ZSTD(1)),
    screen_width UInt16 CODEC(ZSTD(1)),
    screen_height UInt16 CODEC(ZSTD(1)),
    timezone LowCardinality(String) CODEC(ZSTD(1)),

    -- 流量质量
    identity_type LowCardinality(String) CODEC(ZSTD(1)),
    bot_category LowCardinality(String) CODEC(ZSTD(1)),
    quality_reason LowCardinality(String) CODEC(ZSTD(1)),

    event_id UUID CODEC(NONE),
    visible_ms Nullable(UInt64) CODEC(ZSTD(1)),
    scroll_pct Nullable(UInt8) CODEC(ZSTD(1)),
    status Nullable(UInt16) CODEC(ZSTD(1)),

    INDEX session_idx session_id TYPE bloom_filter(0.01) GRANULARITY 4
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, page_id, timestamp, event_id)
SETTINGS index_granularity = 8192;

-- 4. 性能、错误、点击和滚动信号。
-- 注意时间口径：kind = 'vitals' 按 page_time 归属 event_date（查询过滤 page_time）；
-- error / rejection / click / scroll 按 timestamp 归属 event_date（查询过滤 timestamp）。
CREATE TABLE IF NOT EXISTS page_signals
(
    -- 访客、会话和页面。user_id 为业务账号，未登录时留空。
    site_id UUID CODEC(ZSTD(1)),
    visitor_id UUID CODEC(ZSTD(1)),
    visit_id String ALIAS toString(session_id),
    session_id UUID CODEC(ZSTD(1)),
    page_id UUID CODEC(ZSTD(1)),
    user_id String DEFAULT '' CODEC(ZSTD(1)),

    -- timestamp 为业务发生时间。received_at 为服务端接收时间。page_time 为页面打开时间。
    event_ms Int64 ALIAS toUnixTimestamp64Milli(timestamp),
    timestamp DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    received_at DateTime64(3, 'UTC') DEFAULT now64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    page_time DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    event_date Date MATERIALIZED toDate(if(kind = 'vitals', page_time, timestamp), 'UTC'),
    local_date Date CODEC(Delta, ZSTD(1)),

    -- 页面
    host LowCardinality(String) CODEC(ZSTD(1)),
    path String CODEC(ZSTD(1)),

    -- 本次访问的入口和来源。直接访问不被历史来源覆盖。
    entry_path String CODEC(ZSTD(1)),
    referrer_host LowCardinality(String) CODEC(ZSTD(1)),
    referrer_url String CODEC(ZSTD(1)),
    source LowCardinality(String) CODEC(ZSTD(1)),
    channel LowCardinality(String) CODEC(ZSTD(1)),
    utm_source LowCardinality(String) CODEC(ZSTD(1)),
    utm_medium LowCardinality(String) CODEC(ZSTD(1)),
    utm_campaign String CODEC(ZSTD(1)),
    utm_term String CODEC(ZSTD(1)),
    utm_content String CODEC(ZSTD(1)),
    click_source LowCardinality(String) CODEC(ZSTD(1)),

    -- 首次有效来源和最近 30 天的非直接来源。未启用或无记录时留空。
    first_source LowCardinality(String) CODEC(ZSTD(1)),
    first_channel LowCardinality(String) CODEC(ZSTD(1)),
    first_medium LowCardinality(String) CODEC(ZSTD(1)),
    first_campaign String CODEC(ZSTD(1)),
    last_source LowCardinality(String) CODEC(ZSTD(1)),
    last_channel LowCardinality(String) CODEC(ZSTD(1)),
    last_medium LowCardinality(String) CODEC(ZSTD(1)),
    last_campaign String CODEC(ZSTD(1)),

    -- 地域和设备按请求采集时的 IP 与 UA 实时解析写入
    country LowCardinality(String) CODEC(ZSTD(1)),
    region LowCardinality(String) CODEC(ZSTD(1)),
    city LowCardinality(String) CODEC(ZSTD(1)),
    device LowCardinality(String) CODEC(ZSTD(1)),
    browser LowCardinality(String) CODEC(ZSTD(1)),
    browser_version LowCardinality(String) CODEC(ZSTD(1)),
    os LowCardinality(String) CODEC(ZSTD(1)),
    os_version LowCardinality(String) CODEC(ZSTD(1)),
    language LowCardinality(String) CODEC(ZSTD(1)),
    screen_width UInt16 CODEC(ZSTD(1)),
    screen_height UInt16 CODEC(ZSTD(1)),
    timezone LowCardinality(String) CODEC(ZSTD(1)),

    -- 流量质量
    identity_type LowCardinality(String) CODEC(ZSTD(1)),
    bot_category LowCardinality(String) CODEC(ZSTD(1)),
    quality_reason LowCardinality(String) CODEC(ZSTD(1)),

    -- kind 取 vitals、error、rejection、click 或 scroll
    event_id UUID CODEC(NONE),
    kind LowCardinality(String) CODEC(ZSTD(1)),

    -- 应用与视口上下文（供错误详情、热力图和环境/版本筛选直查，免回查 pageviews）
    app_version LowCardinality(String) CODEC(ZSTD(1)),
    environment LowCardinality(String) CODEC(ZSTD(1)),
    viewport_width UInt16 CODEC(ZSTD(1)),
    viewport_height UInt16 CODEC(ZSTD(1)),

    -- 错误
    message String CODEC(ZSTD(1)),
    script String CODEC(ZSTD(1)),
    line UInt32 CODEC(ZSTD(1)),
    col UInt32 CODEC(ZSTD(1)),
    stack String DEFAULT '[]' CODEC(ZSTD(1)),

    -- 热力图
    x UInt8 CODEC(ZSTD(1)),
    y UInt8 CODEC(ZSTD(1)),
    target String CODEC(ZSTD(1)),

    -- Web Vitals 同一页面按 vital_seq 取最新快照
    vital_seq UInt32 CODEC(ZSTD(1)),
    vital_lcp Nullable(Float64) CODEC(ZSTD(1)),
    vital_inp Nullable(Float64) CODEC(ZSTD(1)),
    vital_cls Nullable(Float64) CODEC(ZSTD(1)),
    vital_fcp Nullable(Float64) CODEC(ZSTD(1)),
    vital_ttfb Nullable(Float64) CODEC(ZSTD(1)),
    lcp_parts Array(Float64) CODEC(ZSTD(1)),
    inp_parts Array(Float64) CODEC(ZSTD(1)),

    INDEX page_idx page_id TYPE bloom_filter(0.01) GRANULARITY 4,
    INDEX session_idx session_id TYPE bloom_filter(0.01) GRANULARITY 4,
    INDEX ts_idx timestamp TYPE minmax GRANULARITY 4
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, kind, page_id, event_id)
TTL event_date + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- 5. 回放分片。timestamp 是分片开始时间，page_time 是页面打开时间（用于固定归属日期与分区）。
CREATE TABLE IF NOT EXISTS replay_chunks
(
    -- 访客、会话和页面。user_id 为业务账号，未登录时留空。
    site_id UUID CODEC(ZSTD(1)),
    visitor_id UUID CODEC(ZSTD(1)),
    visit_id String ALIAS toString(session_id),
    session_id UUID CODEC(ZSTD(1)),
    page_id UUID CODEC(ZSTD(1)),
    user_id String DEFAULT '' CODEC(ZSTD(1)),

    -- timestamp 是分片开始时间，page_time 是页面打开时间，保证同页所有分片落在同一 event_date 与分区。
    event_ms Int64 ALIAS toUnixTimestamp64Milli(timestamp),
    timestamp DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    received_at DateTime64(3, 'UTC') DEFAULT now64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    page_time DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    event_date Date MATERIALIZED toDate(page_time, 'UTC'),
    local_date Date CODEC(Delta, ZSTD(1)),

    -- 页面
    host LowCardinality(String) CODEC(ZSTD(1)),
    path String CODEC(ZSTD(1)),

    -- 本次访问的入口和来源。直接访问不被历史来源覆盖。
    entry_path String CODEC(ZSTD(1)),
    referrer_host LowCardinality(String) CODEC(ZSTD(1)),
    referrer_url String CODEC(ZSTD(1)),
    source LowCardinality(String) CODEC(ZSTD(1)),
    channel LowCardinality(String) CODEC(ZSTD(1)),
    utm_source LowCardinality(String) CODEC(ZSTD(1)),
    utm_medium LowCardinality(String) CODEC(ZSTD(1)),
    utm_campaign String CODEC(ZSTD(1)),
    utm_term String CODEC(ZSTD(1)),
    utm_content String CODEC(ZSTD(1)),
    click_source LowCardinality(String) CODEC(ZSTD(1)),

    -- 首次有效来源和最近 30 天的非直接来源。未启用或无记录时留空。
    first_source LowCardinality(String) CODEC(ZSTD(1)),
    first_channel LowCardinality(String) CODEC(ZSTD(1)),
    first_medium LowCardinality(String) CODEC(ZSTD(1)),
    first_campaign String CODEC(ZSTD(1)),
    last_source LowCardinality(String) CODEC(ZSTD(1)),
    last_channel LowCardinality(String) CODEC(ZSTD(1)),
    last_medium LowCardinality(String) CODEC(ZSTD(1)),
    last_campaign String CODEC(ZSTD(1)),

    -- 地域和设备按请求采集时的 IP 与 UA 实时解析写入
    country LowCardinality(String) CODEC(ZSTD(1)),
    region LowCardinality(String) CODEC(ZSTD(1)),
    city LowCardinality(String) CODEC(ZSTD(1)),
    device LowCardinality(String) CODEC(ZSTD(1)),
    browser LowCardinality(String) CODEC(ZSTD(1)),
    browser_version LowCardinality(String) CODEC(ZSTD(1)),
    os LowCardinality(String) CODEC(ZSTD(1)),
    os_version LowCardinality(String) CODEC(ZSTD(1)),
    language LowCardinality(String) CODEC(ZSTD(1)),
    screen_width UInt16 CODEC(ZSTD(1)),
    screen_height UInt16 CODEC(ZSTD(1)),
    timezone LowCardinality(String) CODEC(ZSTD(1)),

    -- 流量质量
    identity_type LowCardinality(String) CODEC(ZSTD(1)),
    bot_category LowCardinality(String) CODEC(ZSTD(1)),
    quality_reason LowCardinality(String) CODEC(ZSTD(1)),

    -- seq 从 0 开始，录像内容保存在 storage_key 指向的文件中。
    seq UInt32 CODEC(ZSTD(1)),
    started_ms Int64 ALIAS event_ms,
    ended_ms Int64 ALIAS toUnixTimestamp64Milli(ended_at),
    ended_at DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    event_count UInt32 CODEC(ZSTD(1)),
    bytes UInt32 CODEC(ZSTD(1)),
    has_full_snapshot UInt8 CODEC(ZSTD(1)),
    viewport_width UInt16 CODEC(ZSTD(1)),
    viewport_height UInt16 CODEC(ZSTD(1)),
    storage_key String CODEC(ZSTD(1)),

    INDEX page_idx page_id TYPE bloom_filter(0.01) GRANULARITY 4,
    INDEX session_idx session_id TYPE bloom_filter(0.01) GRANULARITY 4
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, page_id, seq)
TTL event_date + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- 6. 爬虫请求。由服务端采集，归因于爬虫平台与用途，不生成访客或会话 ID。
CREATE TABLE IF NOT EXISTS bot_requests
(
    site_id UUID CODEC(ZSTD(1)),
    event_id UUID CODEC(NONE),
    -- timestamp 为业务发生时间。received_at 为服务端接收时间。
    event_ms Int64 ALIAS toUnixTimestamp64Milli(timestamp),
    timestamp DateTime64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    received_at DateTime64(3, 'UTC') DEFAULT now64(3, 'UTC') CODEC(Delta, ZSTD(1)),
    event_date Date MATERIALIZED toDate(timestamp, 'UTC'),
    local_date Date CODEC(Delta, ZSTD(1)),

    host LowCardinality(String) CODEC(ZSTD(1)),
    path String CODEC(ZSTD(1)),
    status UInt16 CODEC(ZSTD(1)),
    agent LowCardinality(String) CODEC(ZSTD(1)),
    platform LowCardinality(String) CODEC(ZSTD(1)),
    purpose LowCardinality(String) CODEC(ZSTD(1)),
    verification LowCardinality(String) CODEC(ZSTD(1))
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, timestamp, event_id)
SETTINGS index_granularity = 8192;

-- Apply after table creation or legacy import, including upgrades of populated databases.
ALTER TABLE page_signals
    ADD COLUMN IF NOT EXISTS inp_target String CODEC(ZSTD(1)) AFTER inp_parts,
    COMMENT COLUMN page_id '一次页面加载的 ID，关联页面时同时使用 site_id',
    COMMENT COLUMN page_time '页面打开时间，Vitals 按此时间归属',
    COMMENT COLUMN event_date 'UTC 分区日期，Vitals 取 page_time，其他信号取 timestamp',
    COMMENT COLUMN target '仅用于热力图点击的结构位置，INP 归因见 inp_target',
    COMMENT COLUMN vital_seq '同页完整快照序号，分析时优先查 page_vitals_latest',
    COMMENT COLUMN vital_lcp '最大内容绘制，毫秒',
    COMMENT COLUMN vital_inp '交互到下一帧绘制，毫秒，NULL 表示无样本',
    COMMENT COLUMN vital_cls '累积布局偏移，无单位，0 为有效观测',
    COMMENT COLUMN vital_fcp '首次内容绘制，毫秒',
    COMMENT COLUMN vital_ttfb '首字节等待时间，毫秒',
    COMMENT COLUMN lcp_parts '毫秒，依次为首字节等待、资源加载延迟、资源加载、渲染延迟',
    COMMENT COLUMN inp_parts '毫秒，依次为输入延迟、处理时长、呈现延迟，历史清洗见 page_vitals_latest',
    COMMENT COLUMN inp_target 'INP 控件标签、role 或 data-kognal-target，空串表示无归因';

ALTER TABLE events
    COMMENT COLUMN name '事件名称，手动上报筛选 automatic = 0',
    COMMENT COLUMN props '事件属性 JSON，使用 JSONExtract 系列函数读取',
    COMMENT COLUMN common_props 'SDK register 注册的公共属性 JSON',
    COMMENT COLUMN session_id '访问 ID，关联页面时同时使用 site_id 和 page_id';

ALTER TABLE pageviews
    COMMENT COLUMN page_id '一次页面浏览的 ID，跨表关联同时使用 site_id',
    COMMENT COLUMN visitor_id '访客标识，跨日识别取决于站点留存设置',
    COMMENT COLUMN session_id '访问 ID，同一次访问的多个页面共享',
    COMMENT COLUMN event_date 'timestamp 的 UTC 日期，用于分区过滤',
    COMMENT COLUMN bot_category '已识别的机器人分类，常规流量筛选空串';

-- Keep event_date in the key for partition pruning; collect pins page_time to the parent pageview when clamped.
CREATE OR REPLACE VIEW page_vitals_latest
(
    site_id UUID COMMENT '站点 ID，查询时必须按 site_id 过滤',
    event_date Date COMMENT 'UTC 分区日期，按页面打开时间 page_time 归属',
    page_id UUID COMMENT '一次页面加载的 ID，跨表关联同时使用 site_id',
    page_time DateTime64(3, 'UTC') COMMENT '页面打开时间，Vitals 按此时间归属和过滤',
    session_id UUID COMMENT '访问 ID，同一次访问的多个页面共享',
    visit_id String COMMENT 'session_id 的字符串形式',
    visitor_id UUID COMMENT '访客标识',
    user_id String COMMENT '业务账号，未登录时留空',
    host LowCardinality(String) COMMENT '访问域名',
    path String COMMENT '文档首次加载的路径（SPA 后续交互仍归属首次加载）',
    device LowCardinality(String) COMMENT '设备类型',
    browser LowCardinality(String) COMMENT '浏览器',
    os LowCardinality(String) COMMENT '操作系统',
    country LowCardinality(String) COMMENT '国家/地区代码',
    region LowCardinality(String) COMMENT '省/州',
    city LowCardinality(String) COMMENT '城市',
    language LowCardinality(String) COMMENT '浏览器语言',
    source LowCardinality(String) COMMENT '来源',
    channel LowCardinality(String) COMMENT '渠道',
    app_version LowCardinality(String) COMMENT '应用版本',
    environment LowCardinality(String) COMMENT '运行环境',
    bot_category LowCardinality(String) COMMENT '机器人分类，常规流量筛选空串',
    vital_seq UInt32 COMMENT '同页最新完整快照序号',
    event_id UUID COMMENT '最新快照事件 ID',
    vital_lcp Nullable(Float64) COMMENT '最大内容绘制，毫秒，NULL 表示无样本',
    vital_inp Nullable(Float64) COMMENT '交互到下一帧绘制，毫秒，NULL 表示无样本',
    vital_cls Nullable(Float64) COMMENT '累积布局偏移，无单位，0 为有效观测',
    vital_fcp Nullable(Float64) COMMENT '首次内容绘制，毫秒，NULL 表示无样本',
    vital_ttfb Nullable(Float64) COMMENT '首字节等待时间，毫秒，NULL 表示无样本',
    lcp_parts Array(Float64) COMMENT '毫秒，依次为首字节等待、资源加载延迟、资源加载、渲染延迟',
    inp_parts Array(Float64) COMMENT '毫秒，依次为输入延迟、处理时长、呈现延迟（已过滤异常脏值）',
    inp_target String COMMENT 'INP 控件标签、role 或 data-kognal-target，空串表示无归因'
)
SQL SECURITY INVOKER AS
SELECT site_id, event_date, page_id,
       d.1 AS page_time, d.2 AS session_id, toString(d.2) AS visit_id,
       d.3 AS visitor_id, d.4 AS user_id, d.5 AS host, d.6 AS path,
       d.7 AS device, d.8 AS browser, d.9 AS os,
       d.10 AS country, d.11 AS region, d.12 AS city, d.13 AS language,
       d.14 AS source, d.15 AS channel, d.16 AS app_version, d.17 AS environment,
       d.18 AS bot_category,
       v.1 AS vital_seq, v.2 AS event_id, v.3 AS vital_lcp, v.4 AS vital_inp,
       v.5 AS vital_cls, v.6 AS vital_fcp, v.7 AS vital_ttfb, v.8 AS lcp_parts,
       if(length(v.9) = 3 AND arrayMin(v.9) >= 0 AND arraySum(v.9) <= 60000
          AND abs(arraySum(v.9) - v.4) <= 8, v.9, emptyArrayFloat64()) AS inp_parts,
       v.10 AS inp_target
FROM (
    SELECT site_id, event_date, page_id,
           argMax((page_time, session_id, visitor_id, user_id, host, path, device, browser, os,
                   country, region, city, language, source, channel, app_version, environment,
                   bot_category), (vital_seq, event_id)) AS d,
           argMax((vital_seq, event_id, vital_lcp, vital_inp, vital_cls, vital_fcp, vital_ttfb,
                   lcp_parts, inp_parts, inp_target), (vital_seq, event_id)) AS v
    FROM page_signals FINAL
    WHERE kind = 'vitals'
    GROUP BY site_id, event_date, page_id
);
