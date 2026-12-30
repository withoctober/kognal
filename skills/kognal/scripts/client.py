"""Kognal query client. Add this directory to PYTHONPATH to import Kognal."""
from functools import cached_property
from urllib.parse import quote, urlencode
from uuid import UUID

from config import Client, settings

_DEFAULT = object()


class Kognal(Client):
    def __init__(self, site=None, timeout=60):
        super().__init__(settings(), timeout)
        self.name = self.default if site is None else (site or None)
        self.connection = Connections(self)

    def _resolve_site_id(self, name):
        try:
            return str(UUID(name or ""))
        except ValueError:
            return self.site(name)["id"]

    @cached_property
    def site_id(self):
        return self._resolve_site_id(self.name)

    def stats(self, report, **options):
        return self.request("stats", "POST", {**options, "report": report, "siteId": self.site_id})

    def sql(self, sql, *, site=_DEFAULT, **options):
        if site is _DEFAULT:
            if self.name:
                options["siteId"] = self.site_id
        elif site:
            options["siteId"] = self._resolve_site_id(site)
        return self.request("sql", "POST", {**options, "sql": sql})

    def schema(self, table=None):
        return self.request("schema/" + quote(table, safe="") if table else "schema")

    def _query_string(self, params):
        clean = {}
        for key, value in params.items():
            if value is None:
                continue
            if isinstance(value, bool):
                clean[key] = "true" if value else "false"
            else:
                clean[key] = str(value)
        return ("?" + urlencode(clean)) if clean else ""

    def diagnostics(self, event=None, environment=None, minutes=None):
        qs = self._query_string({
            "siteId": self.site_id,
            "event": event,
            "environment": environment,
            "minutes": minutes,
        })
        return self.request("diagnostics" + qs)

    def set_error_status(self, issue_key, status):
        return self.request(
            f"sites/{self.site_id}/errors/{quote(str(issue_key), safe='')}",
            "PUT",
            {"status": status},
        )

    def sessions(self, **params):
        qs = self._query_string({"siteId": self.site_id, **params})
        return self.request("sessions" + qs)

    def session_timeline(self, visit_id, include_replay=True):
        qs = self._query_string({
            "siteId": self.site_id,
            "includeReplay": include_replay,
        })
        return self.request(f"sessions/{quote(str(visit_id), safe='')}{qs}")

    def annotations(self, **params):
        qs = self._query_string(params)
        return self.request(f"sites/{self.site_id}/annotations{qs}")

    def create_annotation(self, **body):
        return self.request(f"sites/{self.site_id}/annotations", "POST", body)

    def update_annotation(self, annotation_id, **body):
        return self.request(
            f"sites/{self.site_id}/annotations/{quote(str(annotation_id), safe='')}",
            "PUT",
            body,
        )

    def delete_annotation(self, annotation_id):
        return self.request(
            f"sites/{self.site_id}/annotations/{quote(str(annotation_id), safe='')}",
            "DELETE",
        )

    def releases(self, **params):
        qs = self._query_string({"siteId": self.site_id, **params})
        return self.request("releases" + qs)

    def compare_releases(self, from_version, to_version, **params):
        body = {
            **params,
            "siteId": self.site_id,
            "fromVersion": from_version,
            "toVersion": to_version,
        }
        return self.request("releases/compare", "POST", body)

    def site_tokens(self):
        return self.request(f"sites/{self.site_id}/tokens")

    def create_site_token(self, name, scope="site", expires=None):
        body = {"name": name, "scope": scope}
        if expires:
            body["expires"] = expires
        return self.request(f"sites/{self.site_id}/tokens", "POST", body)

    def revoke_site_token(self, token_id):
        return self.request(f"sites/{self.site_id}/tokens/{quote(str(token_id), safe='')}", "DELETE")

    def auto_bind(self, providers=None, replace=False):
        body = {}
        if providers:
            body["providers"] = providers
        if replace:
            body["replace"] = True
        return self.request(f"sites/{self.site_id}/bindings", "POST", body)


class Connections:
    def __init__(self, client):
        self.client = client
        self.gsc = SearchConsole(self)
        self.cf = Cloudflare(self)
        self.adsense = AdSense(self)

    def list(self):
        return self.get("")

    def get(self, path):
        return self.client.request("connections" + path + "?siteId=" + self.client.site_id)

    def post(self, path, **body):
        return self.client.request("connections/" + path, "POST", {**body, "siteId": self.client.site_id})


class SearchConsole:
    def __init__(self, connections):
        self.api = connections

    def query(self, scope="site", **params):
        return self.api.post("gsc/query", scope=scope, params=params)

    def inspect(self, url, scope="site", **params):
        return self.api.post("gsc/inspect", scope=scope, params={**params, "inspectionUrl": url})

    def sitemaps(self):
        return self.api.get("/gsc/sitemaps")


class Cloudflare:
    def __init__(self, connections):
        self.api = connections

    def graphql(self, query, variables=None, **options):
        return self.api.post("cf/graphql", query=query, variables=variables or {}, **options)

    def schema(self):
        return self.api.get("/cf/schema")


class AdSense:
    def __init__(self, connections):
        self.api = connections

    def report(self, scope="site", **params):
        return self.api.post("adsense/report", scope=scope, params=params)

    def metadata(self):
        return self.api.get("/adsense/metadata")
