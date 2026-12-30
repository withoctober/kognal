"""Kognal CLI configuration and HTTP client (Python 3.9+)."""
import argparse
import getpass
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

FILE = Path.home() / ".config" / "kognal" / "config.json"
PROJECT_FILE = ".kognal.json"
_IGNORED_PROJECT_KEYS = frozenset({"url", "token", "api_token"})


def stored():
    return json.loads(FILE.read_text(encoding="utf-8")) if FILE.exists() else {}


def find_project_file(start=None):
    base = Path(start or os.getcwd()).resolve()
    if base.is_file():
        base = base.parent
    for directory in (base, *base.parents):
        candidate = directory / PROJECT_FILE
        if candidate.is_file():
            return candidate
    return None


def project_config(start=None):
    path = find_project_file(start)
    if not path:
        return None, {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise ValueError(f"{path} 不是有效的 JSON: {exc}") from None
    if not isinstance(raw, dict):
        raise ValueError(f"{path} 须为 JSON 对象")
    # Never allow repository files to override server URL or auth tokens.
    cleaned = {k: v for k, v in raw.items() if k not in _IGNORED_PROJECT_KEYS}
    site = cleaned.get("site")
    if site is not None and (not isinstance(site, str) or not site.strip()):
        raise ValueError(f"{path} 的 site 须为非空字符串")
    env = cleaned.get("environment")
    if env is not None and not isinstance(env, str):
        raise ValueError(f"{path} 的 environment 须为字符串")
    if isinstance(site, str):
        cleaned["site"] = site.strip()
    if isinstance(env, str):
        cleaned["environment"] = env.strip()
    return path, cleaned


def save(data):
    FILE.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with os.fdopen(os.open(FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600),
                   "w", encoding="utf-8") as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(data, stream, ensure_ascii=False, indent=2)


def settings(cwd=None):
    data = stored()
    url = (os.getenv("KOGNAL_URL") or data.get("url", "")).rstrip("/")
    # Never forward a saved token to an environment-supplied different server.
    if url != data.get("url"):
        data = {"url": url}
    if os.getenv("KOGNAL_TOKEN"):
        data["token"] = os.environ["KOGNAL_TOKEN"]
    path, proj = project_config(cwd)
    if path:
        data["project_file"] = str(path)
        data["project_config"] = proj
        if proj.get("site"):
            data["project_site"] = proj["site"]
        if proj.get("environment"):
            data["project_environment"] = proj["environment"]
    return data


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class APIError(ValueError):
    def __init__(self, status, detail):
        self.detail = {**detail, "status": status}
        super().__init__(f"HTTP {status} {detail.get('error')}")


class Client:
    def __init__(self, data, timeout=60):
        self.timeout = timeout
        self.url = data.get("url", "").rstrip("/")
        self.token = data.get("token")
        self.project_file = data.get("project_file")
        self.project_site = data.get("project_site")
        self.project_environment = data.get("project_environment")
        self.project_config = data.get("project_config") or {}
        self.default = self.project_site or data.get("default_site")
        if not self.url or not self.token:
            raise ValueError("请运行 config.py init 或同时设置 KOGNAL_URL 和 KOGNAL_TOKEN")
        url = urlsplit(self.url)
        local = url.hostname in ("localhost", "127.0.0.1", "::1")
        if (not url.hostname or url.username is not None or url.path or url.query
                or url.fragment or (url.scheme != "https" and not (local and url.scheme == "http"))):
            raise ValueError("请填写 Kognal HTTPS 根地址，本机可使用 HTTP")
        self.http = build_opener(NoRedirect())

    def request(self, path, method="GET", body=None):
        req = Request(self.url + "/api/v1/" + path, method=method,
                      data=json.dumps(body).encode() if body is not None else None,
                      headers={"User-Agent": "Kognal-CLI/1.0",
                               "Authorization": "Bearer " + self.token,
                               "Content-Type": "application/json"})
        try:
            with self.http.open(req, timeout=self.timeout) as response:
                return json.load(response)
        except HTTPError as exc:
            try:
                detail = json.load(exc)
                if not isinstance(detail, dict):
                    detail = {"error": exc.reason}
            except ValueError:
                detail = {"error": exc.reason}
            raise APIError(exc.code, detail) from None

    def sites(self):
        return self.request("stats")["sites"]

    def site(self, name):
        sites = self.sites()
        name = name or self.default
        if not name:
            if len(sites) == 1:
                return sites[0]
            raise ValueError("请用 --site 指定站点域名或 UUID")
        for item in sites:
            if name.lower() in (item["id"], item["host"].lower()):
                return item
        raise ValueError("未找到已授权的站点，请检查 sites list")


def run(main):
    try:
        result = main()
        if result is not None:
            print(json.dumps(result, ensure_ascii=False))
    except APIError as exc:
        print(json.dumps(exc.detail, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
    except (ValueError, OSError, EOFError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description="配置 Kognal")
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("init", "show", "test", "logout"):
        commands.add_parser(name)
    commands.add_parser("set-default").add_argument("site")
    args = parser.parse_args()
    if args.command == "logout":
        FILE.unlink(missing_ok=True)
        return {"removed": str(FILE), "env_token": bool(os.getenv("KOGNAL_TOKEN"))}
    if args.command == "init":
        print("Kognal URL: ", end="", flush=True, file=sys.stderr)
        data = {"url": input().strip().rstrip("/"), "token": getpass.getpass("API Token: ").strip()}
        sites = Client(data).sites()
        save(data)
        return {"saved": str(FILE), "sites": len(sites)}
    data = settings()
    if args.command == "show":
        result = {"url": data.get("url"), "default_site": data.get("default_site"),
                  "token": "********" if data.get("token") else None}
        if data.get("project_file"):
            result["project_file"] = data["project_file"]
            result["project_site"] = data.get("project_site")
            if data.get("project_environment"):
                result["project_environment"] = data["project_environment"]
        return result
    client = Client(data)
    if args.command == "test":
        return {"url": client.url, "sites": client.sites()}
    site = client.site(args.site)
    config = stored()
    if config.get("url") and config["url"] != client.url:
        raise ValueError("当前环境与本地配置的服务器不同，请显式使用 --site")
    config.update(url=client.url, default_site=site["host"])
    save(config)
    return {"default_site": site["host"]}


if __name__ == "__main__":
    run(main)
