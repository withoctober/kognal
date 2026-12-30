"""Manage Kognal sites, events and goals, and query aggregate statistics. Query raw data and connected services."""
import argparse
import csv
import html
import re
from pathlib import Path
import json
import sys
from uuid import UUID

sys.dont_write_bytecode = True
from config import PROJECT_FILE, project_config, run, settings
from client import Kognal

REPORTS = ("overview trend ranking events conversions funnel funnels segments "
           "ai bots quality search cloudflare adsense journeys retention performance errors heatmaps replays").split()
CLOUDFLARE_TABS = ("overview", "bots", "cache", "errors", "top", "paths")
ADSENSE_TABS = ("trend", "page", "country", "device", "traffic")
ANNOTATION_CATEGORIES = ("release", "experiment", "marketing", "seo", "incident", "other")


def boolean(text):
    if text.lower() not in ("true", "false"):
        raise argparse.ArgumentTypeError("use true or false")
    return text.lower() == "true"


def read_text(path):
    return sys.stdin.read() if path == "-" else Path(path).read_text(encoding="utf-8")


def load_json_params(args):
    params = json.loads(read_text(args.pop("file"))) if "file" in args else args.pop("json")
    if not isinstance(params, dict) or "scope" in params:
        raise ValueError("参数须为 JSON 对象，范围请使用 --scope")
    args.update(params)


def load_graphql_params(args):
    args["query"] = read_text(args.pop("file"))
    if "variables" in args:
        args["variables"] = json.loads(read_text(args["variables"]))


CONNECTION_SPECS = {
    "gsc": {
        "query": {"scope": ("site", "property"), "json_source": True, "prepare": load_json_params},
        "inspect": {"scope": ("site", "property"), "url": True},
        "sitemaps": {},
    },
    "cf": {
        "graphql": {"dates": True, "graphql": True, "prepare": load_graphql_params},
        "schema": {},
    },
    "adsense": {
        "report": {"scope": ("site", "account"), "json_source": True, "prepare": load_json_params},
        "metadata": {},
    },
}


def parse():
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--timeout", type=float, default=argparse.SUPPRESS)
    parser = argparse.ArgumentParser(description=__doc__, argument_default=argparse.SUPPRESS)
    groups = parser.add_subparsers(dest="group", required=True)
    def query_parser(group, name, site=True, dates=False):
        cmd = group.add_parser(name, parents=[common], argument_default=argparse.SUPPRESS)
        cmd.add_argument("--output")
        if site:
            cmd.add_argument("--site")
        if dates:
            for field in ("period", "from", "to"):
                cmd.add_argument("--" + field)
        return cmd

    sql = query_parser(groups, "sql", site=False, dates=True)
    site_group = sql.add_mutually_exclusive_group()
    site_group.add_argument("--site")
    site_group.add_argument("--no-site", dest="site", action="store_const", const="",
                            help="不绑定默认站点，按 UTC 执行跨站查询")
    source = sql.add_mutually_exclusive_group()
    source.add_argument("sql", nargs="?")
    source.add_argument("--file")
    sql.add_argument("--format", choices=("json", "csv"), default="json")
    query_parser(groups, "schema", site=False).add_argument("table", nargs="?", help="指定表名查看列名、类型和注释，例如 schema page_signals")
    diag = query_parser(groups, "diagnostics")
    diag.add_argument("--event", help="仅查看指定事件名的最近样本与丢弃记录")
    diag.add_argument("--environment", help="按运行环境筛选最近事件样本")
    diag.add_argument("--minutes", type=int, help="最近样本时间窗口（1–1440 分钟，默认 15）")

    project = groups.add_parser("project", help="管理当前项目目录的 .kognal.json 绑定").add_subparsers(dest="action", required=True)
    project.add_parser("show", parents=[common], help="查看当前目录向上发现的 .kognal.json")
    proj_init = project.add_parser("init", parents=[common], argument_default=argparse.SUPPRESS,
                                   help="在当前目录创建 .kognal.json 项目绑定")
    proj_init.add_argument("--site", required=True, help="绑定的站点域名或 UUID")
    proj_init.add_argument("--environment", help="默认运行环境，如 production")
    proj_init.add_argument("--path", help="目标目录，默认当前工作目录")
    proj_init.add_argument("--force", action="store_true", help="覆盖已有的 .kognal.json")

    sessions = groups.add_parser("sessions", help="查询代表性会话与完整会话行为剧本").add_subparsers(dest="action", required=True)
    sess_list = query_parser(sessions, "list", dates=True)
    sess_list.add_argument("--issue-key", dest="issueKey", help="仅列出触发指定错误 issueKey 的会话")
    sess_list.add_argument("--path", help="按访问路径筛选")
    sess_list.add_argument("--event", help="按事件名筛选")
    sess_list.add_argument("--environment", help="按运行环境筛选")
    sess_list.add_argument("--app-version", dest="appVersion", help="按应用版本筛选")
    sess_list.add_argument("--has-replay", dest="hasReplay", type=boolean, help="仅筛选带回放录制的会话")
    sess_list.add_argument("--limit", type=int, help="返回条数（1–50，默认 10）")
    sess_tl = query_parser(sessions, "timeline")
    sess_tl.add_argument("visit_id", type=UUID)
    sess_tl.add_argument("--no-replay", dest="includeReplay", action="store_false",
                         help="不解析回放分片交互摘要")

    releases = groups.add_parser("releases", help="按 app_version 查看版本列表与发布健康对比").add_subparsers(dest="action", required=True)
    rel_list = query_parser(releases, "list", dates=True)
    rel_list.add_argument("--environment", help="按运行环境筛选")
    rel_list.add_argument("--limit", type=int, help="返回版本数（1–50，默认 20）")
    rel_cmp = query_parser(releases, "compare", dates=True)
    rel_cmp.add_argument("--from-version", dest="fromVersion", required=True, help="基线版本号")
    rel_cmp.add_argument("--to-version", dest="toVersion", required=True, help="目标版本号")
    rel_cmp.add_argument("--environment", help="按运行环境筛选")

    errors = groups.add_parser("errors", help="更新前端错误问题状态").add_subparsers(dest="action", required=True)
    for action, help_text in (("resolve", "标记错误为已解决"),
                              ("ignore", "标记错误为已忽略"),
                              ("reopen", "重新激活错误")):
        cmd = errors.add_parser(action, parents=[common], argument_default=argparse.SUPPRESS, help=help_text)
        cmd.add_argument("issue_key", help="stats errors 返回的 issue key")
        cmd.add_argument("--site", help="站点域名或 UUID（若项目配置了 .kognal.json 可省略）")

    annotations = groups.add_parser("annotations", help="管理发版、实验、SEO 等变更锚点").add_subparsers(dest="action", required=True)
    ann_list = query_parser(annotations, "list")
    ann_list.add_argument("--from", dest="from")
    ann_list.add_argument("--to", dest="to")
    ann_list.add_argument("--category", choices=ANNOTATION_CATEGORIES)
    ann_list.add_argument("--app-version", dest="appVersion")
    ann_list.add_argument("--environment")
    ann_list.add_argument("--limit", type=int)
    for action in ("create", "update"):
        cmd = annotations.add_parser(action, parents=[common], argument_default=argparse.SUPPRESS)
        cmd.add_argument("--site")
        if action == "update":
            cmd.add_argument("id", type=UUID)
        cmd.add_argument("--title", required=action == "create")
        cmd.add_argument("--at", help="ISO 8601 时间（带时区偏移），默认当前时间")
        cmd.add_argument("--category", choices=ANNOTATION_CATEGORIES)
        cmd.add_argument("--description")
        cmd.add_argument("--app-version", dest="appVersion")
        cmd.add_argument("--commit", dest="commitSha")
        cmd.add_argument("--environment")
    ann_del = annotations.add_parser("delete", parents=[common], argument_default=argparse.SUPPRESS)
    ann_del.add_argument("id", type=UUID)
    ann_del.add_argument("--site")
    ann_del.add_argument("--yes", required=True, action="store_true")
    connections = groups.add_parser("connection").add_subparsers(dest="provider", required=True)
    query_parser(connections, "list")
    for provider, specs in CONNECTION_SPECS.items():
        actions = connections.add_parser(provider).add_subparsers(dest="action", required=True)
        for name, spec in specs.items():
            cmd = query_parser(actions, name, dates=spec.get("dates", False))
            if "scope" in spec:
                cmd.add_argument("--scope", choices=spec["scope"])
            if spec.get("json_source"):
                source = cmd.add_mutually_exclusive_group(required=True)
                source.add_argument("--json", type=json.loads)
                source.add_argument("--file")
            if spec.get("url"):
                cmd.add_argument("--url", required=True)
            if spec.get("graphql"):
                cmd.add_argument("--file", required=True)
                cmd.add_argument("--variables")
    stats = query_parser(groups, "stats")
    stats.add_argument("report", choices=REPORTS)
    stats.add_argument("--match-day", dest="matchDay", type=boolean, help="按星期几对齐对比期")
    stats.add_argument("--funnel-scope", dest="funnelScope", choices=("visitor", "visit"))
    stats.add_argument("--funnel-mode", dest="funnelMode", choices=("closed", "open"))
    stats.add_argument("--funnel-strict", dest="funnelStrict", type=boolean, help="要求漏斗步骤紧邻")
    stats.add_argument("--granularity", choices=("day", "week", "month"), help="留存粒度")
    stats.add_argument("--tab",
                       help="Cloudflare 默认 overview，AdSense 默认 trend")
    stats.add_argument("--agent", help="Cloudflare paths 报表的爬虫名称，如 GPTBot")
    stats.add_argument("--vital", type=str.upper, choices=("LCP", "INP", "CLS", "FCP", "TTFB"),
                       help="performance 指标，默认全部。加 --dimension path/device/browser/country 查排行")
    for key in ("period", "from", "to", "compare", "interval", "view", "dimension",
                "funnel", "selected", "keyword", "anchor"):
        stats.add_argument("--" + key)
    for key, dest in (("compare-from", "compareFrom"), ("compare-to", "compareTo"),
                      ("issue-state", "issueState"), ("issue-order", "issueOrder")):
        stats.add_argument("--" + key, dest=dest)
    for key in ("page", "limit", "offset"):
        stats.add_argument("--" + key, type=int)
    stats.add_argument("--min-duration", dest="minDuration", type=int)
    for key in ("machine", "filters", "trail"):
        stats.add_argument("--" + key, type=json.loads)
    for key in ("reverse", "fold"):
        stats.add_argument("--" + key, type=boolean)

    sites = groups.add_parser("sites").add_subparsers(dest="action", required=True)
    sites.add_parser("list", parents=[common])
    create = sites.add_parser("create", parents=[common])
    create.add_argument("host")
    create.add_argument("--timezone", required=True)
    for key in ("get", "snippet"):
        cmd = sites.add_parser(key, parents=[common])
        cmd.add_argument("site", nargs="?")
        if key == "snippet":
            cmd.add_argument("--lite", action="store_true", help="仅数据分析")
    update = sites.add_parser("update", parents=[common], argument_default=argparse.SUPPRESS)
    update.add_argument("site", nargs="?")
    for key in ("retention", "first", "outbound", "download", "form", "heatmaps"):
        update.add_argument("--" + key, type=boolean)
    update.add_argument("--performance", type=boolean, help="同时控制性能数据和前端错误")
    update.add_argument("--hosts", type=json.loads)
    update.add_argument("--excluded-referrers", dest="excludedReferrers", type=json.loads)
    update.add_argument("--property-mode", dest="propertyMode", choices=("auto", "allowlist", "blocklist"))
    update.add_argument("--keys", type=json.loads)
    update.add_argument("--blocked-keys", dest="blockedKeys", type=json.loads)
    update.add_argument("--query-keys", dest="queryKeys", type=json.loads)
    replay = update.add_argument_group("访问回放")
    replay.add_argument("--replay", dest="enabled", type=boolean, help="true 或 false")
    replay.add_argument("--replay-sample-rate", dest="sampleRate", type=float, help="0.01–1，1 表示 100%%")
    replay.add_argument("--replay-retention-days", dest="retentionDays", type=int, help="保留 1–90 天")
    replay.add_argument("--replay-max-duration-min", dest="maxDurationMin", type=int, help="最长 5–120 分钟")
    replay.add_argument("--replay-mask-all-inputs", dest="maskAllInputs", type=boolean)
    replay.add_argument("--replay-mask-all-text", dest="maskAllText", type=boolean)
    replay.add_argument("--replay-block-selector", dest="blockSelector")
    replay.add_argument("--replay-exclude-paths", dest="excludePaths", type=json.loads, help="路径 JSON 数组")
    bind = sites.add_parser("bind", parents=[common], argument_default=argparse.SUPPRESS,
                            help="从已集成的账户自动匹配并绑定 Cloudflare / GSC / AdSense")
    bind.add_argument("site", nargs="?")
    bind.add_argument("--providers", type=json.loads, help='可选 JSON 数组，如 ["cloudflare","google"]')
    bind.add_argument("--replace", action="store_true", help="替换已有绑定")

    tokens = groups.add_parser("tokens", help="管理单站 API 令牌（只读或发版锚点 CI）").add_subparsers(dest="action", required=True)
    tok_list = tokens.add_parser("list", parents=[common], argument_default=argparse.SUPPRESS, help="列出本站 API 令牌")
    tok_list.add_argument("--site")
    tok_create = tokens.add_parser("create", parents=[common], argument_default=argparse.SUPPRESS, help="签发单站 API 令牌（明文仅返回一次）")
    tok_create.add_argument("--site")
    tok_create.add_argument("--name", required=True, help="令牌名称，如 github-ci")
    tok_create.add_argument("--scope", choices=("site", "annotations"), default="site",
                            help="site=单站只读，annotations=仅读写本站发版锚点（CI）")
    tok_create.add_argument("--expires", help="可选 ISO 8601 到期时间（含时区偏移）")
    tok_revoke = tokens.add_parser("revoke", parents=[common], argument_default=argparse.SUPPRESS, help="撤销单站 API 令牌")
    tok_revoke.add_argument("id", type=UUID)
    tok_revoke.add_argument("--site")
    tok_revoke.add_argument("--yes", required=True, action="store_true")

    events = groups.add_parser("events", help="站点设置中的事件管理，按时间统计用 stats events")
    actions = events.add_subparsers(dest="action", required=True)
    listing = actions.add_parser("list", parents=[common], help="列出历史事件和关键事件配置")
    listing.add_argument("--site")
    listing.add_argument("--keyword", help="按事件名或属性名搜索")
    listing.add_argument("--key-only", action="store_true", help="仅列出已加星的事件")
    for action, help_text in (("mark", "设为关键事件"), ("unmark", "取消关键事件")):
        cmd = actions.add_parser(action, parents=[common], help=help_text)
        cmd.add_argument("--site")
        cmd.add_argument("--name", required=True, help="精确事件名，区分大小写")
        if action == "unmark":
            cmd.add_argument("--yes", action="store_true", required=True,
                             help="删除对应的无属性条件转化目标，保留事件数据")

    for group in ("goals", "funnels", "segments"):
        actions = groups.add_parser(group).add_subparsers(dest="action", required=True)
        for action in ("list", "create", "update", "delete"):
            cmd = actions.add_parser(action, parents=[common], argument_default=argparse.SUPPRESS)
            cmd.add_argument("--site")
            if action in ("update", "delete"):
                cmd.add_argument("id", type=UUID)
            if action == "delete":
                cmd.add_argument("--yes", required=True, action="store_true")
            if action not in ("create", "update"):
                continue
            cmd.add_argument("--label", required=True)
            if group == "goals":
                cmd.add_argument("--kind", choices=["event", "pageview"], required=True)
                cmd.add_argument("--value", required=True)
                cmd.add_argument("--props", type=json.loads)
            elif group == "funnels":
                cmd.add_argument("--steps", type=json.loads, required=True)
            else:
                cmd.add_argument("--conditions", type=json.loads, required=True)
    args = vars(parser.parse_args())
    if args["group"] == "sites" and args["action"] == "update":
        fields = ("enabled", "sampleRate", "retentionDays", "maxDurationMin",
                  "maskAllInputs", "maskAllText", "blockSelector", "excludePaths")
        changes = {key: args.pop(key) for key in fields if key in args}
        if changes:
            args["replay"] = changes
    if args.get("report") == "ranking" and "dimension" not in args:
        parser.error("ranking requires --dimension")
    report = args.get("report")
    if report != "funnel" and any(k in args for k in ("funnelScope", "funnelMode", "funnelStrict")):
        parser.error("--funnel-scope, --funnel-mode and --funnel-strict require stats funnel")
    if "granularity" in args and report != "retention":
        parser.error("--granularity requires stats retention")
    if args["group"] != "annotations":
        for field, start, end, flags in (
            ("period", "from", "to", "--from 和 --to"),
            ("compare", "compareFrom", "compareTo", "--compare-from 和 --compare-to"),
        ):
            mode = args.get(field)
            if mode == "custom" or start in args or end in args:
                if field == "period" and mode in ("month", "year") and end not in args:
                    continue
                if mode not in (None, "custom") or start not in args or end not in args:
                    parser.error(f"请同时提供 {flags}，并省略 --{field} 或使用 custom")
                args[field] = "custom"
    if "tab" in args:
        tabs = {"cloudflare": CLOUDFLARE_TABS, "adsense": ADSENSE_TABS}.get(report, ())
        if not tabs:
            parser.error(f"stats {report} 不支持 --tab，请移除此参数")
        if args["tab"] not in tabs:
            parser.error(f"stats {report} --tab 可选值为 {', '.join(tabs)}")
    if "agent" in args and args.get("tab") != "paths":
        parser.error("--agent requires stats cloudflare --tab paths")
    if report in ("search", "cloudflare", "adsense"):
        if args.get("filters") or args.get("view", "all") != "all" or "machine" in args or "dimension" in args:
            parser.error(f"stats {report} does not support visit filters, views, --machine or --dimension")
    if report in ("search", "adsense") and args.get("period") == "realtime":
        parser.error(f"stats {report} does not support realtime")
    if report == "adsense" and args.get("period") == "24h":
        if args.get("offset") or args.get("compare", "off") != "off" or args.get("tab", "trend") != "trend":
            parser.error("AdSense 24h 仅显示账户今日收益。明细或对比请用 --period today")
    if "vital" in args and args.get("report") != "performance":
        parser.error("--vital requires stats performance")
    if args.get("report") == "performance" and "dimension" in args:
        if args["dimension"] not in ("path", "device", "browser", "country"):
            parser.error("performance --dimension must be path, device, browser or country")
    return args


def query(client, group, action, args):
    if group == "stats":
        return client.stats(**args)
    if group == "diagnostics":
        return client.diagnostics(**args)
    if group == "schema":
        return client.schema(**args)
    if group == "sql":
        if "sql" not in args:
            args["sql"] = read_text(args.pop("file", "-"))
        return client.sql(**args)
    if group == "sessions":
        if action == "list":
            return client.sessions(**args)
        visit_id = args.pop("visit_id")
        return client.session_timeline(visit_id, include_replay=args.pop("includeReplay", True))
    if group == "releases":
        if action == "list":
            return client.releases(**args)
        return client.compare_releases(args.pop("fromVersion"), args.pop("toVersion"), **args)
    if group == "annotations" and action == "list":
        return client.annotations(**args)
    provider = args.pop("provider")
    if provider == "list":
        return client.connection.list()
    prepare = CONNECTION_SPECS[provider][action].get("prepare")
    if prepare:
        prepare(args)
    return getattr(getattr(client.connection, provider), action)(**args)


def csv_cell(value):
    if isinstance(value, (list, dict)):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, str) and re.match(r"^\s*[=+@\-＝＋＠－]|^[\t\r\n]", value):
        return "'" + value
    return value


def output(result, path, fmt):
    if not path and fmt == "json":
        return result
    stream = open(path, "w", newline="", encoding="utf-8") if path else sys.stdout
    try:
        if fmt == "csv":
            names = [col["name"] for col in result["columns"]]
            writer = csv.writer(stream)
            writer.writerow(csv_cell(name) for name in names)
            for row in result["rows"]:
                writer.writerow(csv_cell(row[name]) for name in names)
        else:
            json.dump(result, stream, ensure_ascii=False)
    finally:
        if path:
            stream.close()
    if path:
        meta = result.get("meta", {}) if isinstance(result, dict) else {}
        row_count = meta.get("rowCount")
        if row_count is None and isinstance(result, dict):
            for key in ("timeline", "sessions", "releases", "annotations", "rows"):
                if isinstance(result.get(key), list):
                    row_count = len(result[key])
                    break
        truncated = meta.get("truncated")
        if truncated is None and isinstance(result, dict):
            truncated = result.get("truncated")
        return {"output": path, "rowCount": row_count, "truncated": truncated}


def handle_project(action, args):
    if action == "show":
        data = settings()
        path, cfg = project_config()
        return {
            "file": str(path) if path else None,
            "config": cfg,
            "effective_site": cfg.get("site") or data.get("default_site"),
            "default_site": data.get("default_site"),
        }
    target_dir = Path(args.get("path") or ".").resolve()
    target = target_dir / PROJECT_FILE
    if target.exists() and not args.get("force"):
        raise ValueError(f"{target} 已存在，如需覆盖请加 --force")
    payload = {"site": args["site"].strip()}
    if not payload["site"]:
        raise ValueError("--site 不能为空")
    if args.get("environment"):
        payload["environment"] = args["environment"].strip()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {"file": str(target), "config": payload}


def require_write_site(explicit_site, client):
    if not explicit_site and not client.project_site:
        raise ValueError("写入操作请用 --site 指定站点或在项目目录配置 .kognal.json")


def main():
    args = parse()
    group = args.pop("group")
    action = args.pop("action", None)
    if group == "project":
        return handle_project(action, args)
    explicit_site = args.pop("site", None)
    client = Kognal(explicit_site, args.pop("timeout", 60))
    if group in ("sql", "schema", "stats", "diagnostics", "connection", "sessions", "releases") or (
        group == "annotations" and action == "list"
    ):
        path = args.pop("output", None)
        fmt = args.pop("format", "json")
        return output(query(client, group, action, args), path, fmt)
    if group == "sites":
        if action == "list":
            return {"sites": client.sites()}
        if action == "create":
            return client.request("sites", "POST", args)
    if group == "errors":
        require_write_site(explicit_site, client)
        status = {"resolve": "resolved", "ignore": "ignored", "reopen": "active"}[action]
        return client.set_error_status(args["issue_key"], status)
    if group == "annotations":
        require_write_site(explicit_site, client)
        if action == "delete":
            return client.delete_annotation(args["id"])
        if action == "create":
            if "environment" not in args and client.project_environment:
                args["environment"] = client.project_environment
            return client.create_annotation(**args)
        ann_id = args.pop("id")
        return client.update_annotation(ann_id, **args)
    if (group == "sites" and action in ("update", "bind")) or (
        group == "events" and action != "list"
    ) or (
        group == "tokens" and action != "list"
    ) or (
        group in ("goals", "funnels", "segments") and action != "list"
    ):
        require_write_site(explicit_site, client)
    site_id = client.site_id
    path = "sites/" + site_id
    if group == "sites":
        if action == "update":
            if not args:
                raise ValueError("请指定要更新的字段")
            return client.request(path, "PATCH", args)
        if action == "bind":
            body = {}
            if "providers" in args:
                body["providers"] = args["providers"]
            if args.get("replace"):
                body["replace"] = True
            return client.request(path + "/bindings", "POST", body)
        result = client.request(path)
        if action == "snippet":
            filename = "tracker.lite.js" if args.get("lite") else "tracker.js"
            src = html.escape(client.url + "/sdk/" + filename + "?v=4")
            key = html.escape(result["publicKey"])
            return {"host": result["host"],
                    "snippet": f'<script defer src="{src}" data-site="{key}"></script>'}
        return result
    path += "/" + group
    if group == "tokens":
        if action == "list":
            return client.request(path)
        if action == "create":
            return client.request(path, "POST", args)
        return client.request(path + "/" + str(args.pop("id")), "DELETE")
    if group == "events":
        if action != "list":
            return client.request(path, "POST", {"name": args["name"], "keyEvent": action == "mark"})
        rows = client.request(path)["events"]
        if args["key_only"]:
            rows = [row for row in rows if row.get("goal")]
        if args["keyword"]:
            term = args["keyword"].strip().casefold()
            rows = [row for row in rows
                    if any(term in text.casefold() for text in [row["name"], *row["keys"]])]
        return {"events": rows}
    if action == "list":
        return client.request(path)
    if action == "create":
        return client.request(path, "POST", args)
    path += "/" + str(args.pop("id"))
    if action == "delete":
        return client.request(path, "DELETE")
    return client.request(path, "PUT", args)


if __name__ == "__main__":
    run(main)
