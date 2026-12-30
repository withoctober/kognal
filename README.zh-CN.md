# Kognal

**基于 ClickHouse 与 PostgreSQL 的自托管、Agent-First 隐私友好网站分析平台。**

[English](./README.md) · [简体中文](./README.zh-CN.md) · [自托管与功能手册](./docs/self-hosting.md) · [架构设计](./docs/architecture.md) · [Agent Skill](./skills/kognal/SKILL.md)

Kognal 既为产品和研发团队提供极速、默认无 Cookie 的数据分析看板，也为 AI 编程 Agent（Claude Code、Cursor、Codex 等）提供原生的生产现场能力：在代码仓库内直接验收新埋点、阅读脱敏会话时间线、对比发版回归并执行只读 ClickHouse SQL。

---

## 核心特性

- **Agent-First 研发闭环**：仓库内配置一份 `.kognal.json`，AI Agent 即可直接执行埋点自检（`diagnostics`）、读取文本化回放剧本（`sessions timeline`）、按 `app_version` 对比发版回归（`releases compare`），以及执行受限的 ClickHouse 只读 SQL。
- **全栈网站分析**：多站点实时在线、UTM 与首/末次归因、2–8 步转化漏斗、用户路径探索、留存队列、完整报表 ZIP/CSV 导出以及带密码/有效期的只读分享链接。
- **性能监控、报错、热力图与回放**：真实用户五项 Core Web Vitals（含 INP 控件归因）、自动分组的前端 JS 报错、点击与滚动热力图，以及按需开启、默认脱敏的 `rrweb` 访问回放。
- **AI 流量与多源聚合**：自动过滤机器人噪音、单独统计 ChatGPT / Perplexity 推荐与已验证 AI 爬虫，并原生接入 **Google Search Console**、**Cloudflare** 与 **Google AdSense**。
- **轻量、隐私友好、易于部署**：Lite 脚本仅约 5 KB（gzip），默认无 Cookie、免隐私弹窗，内置 DB-IP 离线地域库，完整支持中英双语界面，一条 Docker Compose 命令即可启动。

---

## 快速部署（Docker Compose）

前置依赖：Docker 与 Docker Compose。

```sh
git clone https://github.com/withoctober/kognal.git
cd kognal
cp .env.example .env

# 生成 PostgreSQL 与 ClickHouse 随机强密码
umask 077
sed -i.bak \
  -e "s/POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" \
  -e "s/CLICKHOUSE_PASSWORD=.*/CLICKHOUSE_PASSWORD=$(openssl rand -hex 32)/" \
  .env && rm -f .env.bak

# 拉取预构建镜像并启动（如需本地构建可加 --build）
docker compose up -d

# 创建初始管理员账号
docker compose exec app node scripts/create-admin.mjs
```

打开 `http://127.0.0.1:3000`，使用终端打印的初始密码登录，添加域名并将追踪脚本粘贴到网站 `<head>`：

```html
<script
  defer
  src="https://analytics.example.com/sdk/tracker.lite.js?v=4"
  data-site="your-site-key"
  data-app-version="1.0.0"
  data-environment="production"
></script>
```

> 生产环境建议配合 HTTPS 反向代理，并在 `.env` 中设置 `TRUST_PROXY=1`、`PUBLIC_URL` 与 `SUPPORT_EMAIL`。详细的反向代理、数据迁移升级、Google / Cloudflare OAuth 配置、只读 SQL 开关及压测说明请见 [自托管与功能手册](./docs/self-hosting.md)。

---

## 接入 AI Agent（Skill 与 CLI）

仓库内置零第三方依赖的 Python 3.9+ CLI 与 Agent Skill（[`skills/kognal`](./skills/kognal/SKILL.md)）：

```sh
# 将 Skill 安装到本地全局目录
mkdir -p ~/.agents/skills && cp -R skills/kognal ~/.agents/skills/

# 配置 Kognal 地址与 API 令牌
python3 ~/.agents/skills/kognal/scripts/config.py init
python3 ~/.agents/skills/kognal/scripts/config.py test

# 在业务项目仓库绑定站点（生成 .kognal.json）
python3 ~/.agents/skills/kognal/scripts/kognal.py project init \
  --site example.com --environment production

# 验收埋点、对比发版回归或查看流量概览
python3 ~/.agents/skills/kognal/scripts/kognal.py diagnostics --event signup_success --minutes 15
python3 ~/.agents/skills/kognal/scripts/kognal.py releases compare --from-version 1.9.0 --to-version 2.0.0
python3 ~/.agents/skills/kognal/scripts/kognal.py stats overview --period 7d --compare previous
```

---

## 本地开发

需要 Node.js 24+、PostgreSQL 16+ 和 ClickHouse 26.8+：

```sh
cp .env.example .env
npm ci
npm run migrate
npm run admin
npm run dev
```

生成模拟演示站（含访问数据与模拟回放）：

```sh
node scripts/seed-demo.mjs
```

运行类型检查、测试与生产构建：

```sh
npm run check
npm test
npm run build
```

---

## 文档导航

- [自托管与功能手册](./docs/self-hosting.md) — Docker Compose、数据库升级、Cloudflare / GSC / AdSense 集成、回放存储与混合压测
- [架构设计](./docs/architecture.md) — PostgreSQL + ClickHouse 架构分层与报表模型
- [Agent Skill 命令参考](./skills/kognal/references/api.md) — CLI 完整参数、只读 SQL、诊断与发版工作流
- [贡献指南](./CONTRIBUTING.md) · [安全披露策略](./SECURITY.md)

---

## 开源协议与致谢

本项目采用 **GNU Affero General Public License v3.0（AGPL-3.0）** 开源协议，详见 [LICENSE](./LICENSE)。

IP 地理位置离线数据来自 [DB-IP](https://db-ip.com)（[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)），署名说明见 [NOTICE](./NOTICE)。
