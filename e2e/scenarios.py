"""UI workflows. Mutations must originate in the page, not direct API calls."""

import json
import sys

from playwright.sync_api import expect

ONLINE = "http://127.0.0.1:16001"
OFFLINE = "socks5://127.0.0.1:16002"


class Workflows:
    def __init__(self, page, home, output, report):
        self.page = page
        self.home = home
        self.output = output
        self.report = report
        self.rows = page.locator("tbody tr")
        self.modal = page.locator("#modal")
        self.confirm = self.modal.locator('button[type="submit"]')

    def passed(self, step):
        self.report["steps"].append(step)
        print(f"PASS: {step}", flush=True)

    def clicks(self, op):
        """Read simulated actions to confirm *which* profile was actually launched."""
        log = self.home / "fixture.jsonl"
        lines = log.read_text(encoding="utf-8").splitlines() if log.is_file() else []
        return [entry for line in lines if (entry := json.loads(line))["op"] == op]

    def nav(self, section):
        self.page.locator(f'#nav [data-id="{section}"]').click()

    def op(self, action, parent=None):
        return (parent or self.page).locator(f'[data-op="{action}"]')

    def row(self, label):
        return self.rows.filter(has=self.page.get_by_text(label, exact=True))

    def exchange(self, operation):
        return self.page.expect_response(
            lambda r: r.request.method == "POST"
            and r.url.endswith("/api")
            and r.request.post_data_json["op"] == operation
        )

    def submit(self, operation):
        """Wait on the exact operation to avoid races with background refresh."""
        with self.exchange(operation) as result:
            self.confirm.click()
        assert result.value.ok, f"{operation} returned {result.value.status}"
        expect(self.modal).not_to_be_visible()
        return result.value.json()

    def snap(self, name):
        self.page.screenshot(path=self.output / (name + ".png"), animations="disabled")

    def start(self):
        self.op("new").click()
        self.modal.locator('[name="name"]').fill("项目")
        self.modal.locator('[name="group"]').fill("工程")
        self.modal.locator('[name="count"]').fill("2")
        self.modal.locator('[name="urls"]').fill("https://workspace.test/")
        state = self.submit("save")
        expect(self.rows).to_have_count(2)
        self.profiles = {p["name"]: p["id"] for p in state["profiles"]}
        assert len(set(self.profiles.values())) == 2
        self.page.reload()
        expect(self.row("项目 02")).to_be_visible()
        self.passed("create two distinct profiles and reload")

    def routes(self):
        self.nav("proxy")
        self.op("import", self.page.locator("#primary")).click()
        rows = self.modal.locator('[name="rows"]')
        rows.fill(f"invalidated {ONLINE}\ninvalid socks5://broken")
        self.confirm.click()
        expect(self.modal.locator("#warning")).to_contain_text("2")
        rows.fill(f"本机线路 {ONLINE}\n\n故障线路 {OFFLINE}\n重复 {ONLINE}")
        self.confirm.click()
        expect(self.modal.locator("#routePlan")).to_contain_text("第 4 行 · 与第 1 行重复")
        expect(self.rows).to_have_count(0)
        rows.fill(f"本机线路 {ONLINE}\n故障线路 {OFFLINE}\n重复 {ONLINE}")
        expect(self.confirm).to_have_text("预览导入")
        self.confirm.click()
        expect(self.confirm).to_have_text("确认导入 2 条")
        self.passed("proxy preview shows physical line numbers and resets after input changes")
        state = self.submit("import")
        expect(self.rows).to_have_count(2)
        self.routes_by_name = {r["name"]: r["id"] for r in state["routes"]}
        assert set(self.routes_by_name) == {"本机线路", "故障线路"}
        self.op("checkAll").click()
        expect(self.row("本机线路")).to_contain_text("TCP")
        expect(self.row("故障线路")).to_contain_text("模拟线路离线")
        assert not self.clicks("verify")
        self.snap("proxies")
        self.passed("invalid import rollback, endpoint deduplication and isolated checks")

    def bind_and_start(self):
        self.nav("env")
        for profile, route in (("项目 01", "本机线路"), ("项目 02", "模拟故障")):
            self.row(profile).locator(".rowbox").check()
            self.op("bind", self.page.locator("#batch")).click()
            self.modal.locator('[name="route"]').select_option(value=self.routes_by_name[route])
            state = self.submit("bind")
            assert any(
                p["id"] == self.profiles[profile] and p["route"] == self.routes_by_name[route]
                for p in state["profiles"]
            )
        self.nav("proxy")
        expect(self.op("drop", self.row("本机线路"))).to_be_disabled()
        self.nav("env")
        self.page.locator("#all").check()
        self.op("start", self.page.locator("#batch")).click()
        self.confirm.click()
        expect(self.modal).to_contain_text("模拟线路离线")
        self.op("cancel", self.modal).first.click()
        expect(self.row("项目 01")).to_contain_text("运行中")
        expect(self.op("start", self.row("项目 02"))).to_be_enabled()
        assert self.clicks("launch") == [
            {"op": "launch", "profile": self.profiles["项目 01"], "proxy": "--proxy-server=" + ONLINE}
        ]
        self.passed("route binding, deletion guard and partial launch without network fallback")

    def copies_and_groups(self):
        self.nav("templates")
        self.op("template", self.page.locator(".card").filter(has_text="论文阅读")).click()
        self.modal.locator('[name="name"]').fill("文献阅读")
        self.modal.locator('[name="group"]').fill("科研")
        self.submit("save")
        expect(self.rows).to_have_count(3)
        self.page.locator("#group").select_option(value="工程")
        expect(self.rows).to_have_count(2)
        self.op("copy", self.row("项目 01")).click()
        self.modal.locator('[name="name"]').fill("项目副本")
        state = self.submit("save")
        copy = next(p for p in state["profiles"] if p["name"] == "项目副本")
        assert copy["id"] not in self.profiles.values() and not copy["running"]
        assert copy["route"] == self.routes_by_name["本机线路"]
        self.snap("desktop")
        self.op("archive", self.row("项目副本")).click()
        self.submit("archive")
        expect(self.rows).to_have_count(3)
        self.nav("bin")
        self.op("restore", self.row("项目副本")).click()
        expect(self.rows).to_have_count(0)
        self.nav("env")
        expect(self.rows).to_have_count(4)
        self.page.locator("#query").fill("副本")
        expect(self.rows).to_have_count(1)
        expect(self.row("项目副本")).to_be_visible()
        self.page.locator("#query").fill("")
        self.passed("built-in template, grouping, copy, archive, restore and search")

    def narrow(self):
        self.page.set_viewport_size({"width": 800, "height": 800})
        self.nav("env")
        self.snap("narrow")
        self.op("edit", self.row("文献阅读")).click()
        title = "测试 <em id=literal>安全</em>"
        self.modal.locator('[name="name"]').fill(title)
        self.submit("save")
        expect(self.row(title)).to_be_visible()
        expect(self.page.locator("#literal")).to_have_count(0)
        assert self.page.evaluate(
            "() => document.documentElement.scrollWidth <= window.innerWidth + 1"
        ), "Content spills outside the management window"
        self.passed("narrow layout, editing and literal markup rendering")

    def verify_and_edit(self):
        self.op("verify", self.row("本机线路")).click()
        expect(self.modal).to_contain_text("api.ipify.org")
        self.op("cancel", self.modal).first.click()
        assert not self.clicks("verify")
        self.op("verify", self.row("本机线路")).click()
        result = self.submit("verify")
        assert result["probe"]["ip"] == "192.0.2.17"
        expect(self.row("本机线路")).to_contain_text("192.0.2.17")
        assert self.clicks("verify") == [{"op": "verify", "endpoint": ONLINE}]
        self.op("editRoute", self.row("故障线路")).click()
        self.modal.locator('[name="name"]').fill("模拟故障")
        state = self.submit("editRoute")
        old_id = self.routes_by_name["故障线路"]
        self.routes_by_name = {r["name"]: r["id"] for r in state["routes"]}
        assert self.routes_by_name["模拟故障"] == old_id
        expect(self.row("模拟故障")).to_be_visible()
        self.passed("explicit external-check consent with mock result and proxy edit")

    def templates(self):
        self.nav("env")
        self.op("saveTemplate", self.row("项目 01")).click()
        self.modal.locator('[name="name"]').fill("实验模板")
        state = self.submit("saveTemplate")
        template = state["templates"][0]
        assert template["urls"] == ["https://workspace.test/"]
        assert "route" not in template
        self.nav("templates")
        self.op("template").and_(self.page.locator(f'[data-id="{template["id"]}"]')).click()
        expect(self.modal.locator('[name="route"]')).to_have_value("")
        self.modal.locator('[name="name"]').fill("实验副本")
        state = self.submit("save")
        template_profile = next(p for p in state["profiles"] if p["name"] == "实验副本")
        assert template_profile["route"] == ""
        assert template_profile["urls"] == template["urls"]
        expect(self.rows).to_have_count(5)
        self.passed("custom template saves URLs while excluding route and session")

    def backup(self):
        self.nav("backup")
        self.op("exportConfig").click()
        with self.page.expect_download() as pending:
            self.submit("exportConfig")
        destination = self.home / "backup.json"
        pending.value.save_as(destination)
        original = json.loads(destination.read_text(encoding="utf-8-sig"))
        assert set(original) == {"format", "version", "profiles", "routes", "templates"}
        assert original["format"] == "orbit-config"
        assert len(original["profiles"]) == 5
        assert len(original["templates"]) == 1
        assert len(original["routes"]) == 2
        for profile in original["profiles"]:
            assert set(profile) == {"name", "group", "route", "urls", "archived"}
        with self.page.expect_file_chooser() as chooser:
            self.op("importConfig").click()
        with self.exchange("previewConfig") as preview:
            chooser.value.set_files(destination)
        summary = preview.value.json()["summary"]
        assert summary == {"profiles": 5, "templates": 1, "routes": 0, "duplicates": 2}
        expect(self.modal).to_be_visible()
        self.snap("restore")
        state = self.submit("importConfig")
        assert len(state["profiles"]) == 10
        assert len(state["templates"]) == 2
        assert len(state["routes"]) == 2
        first = next(p for p in state["profiles"] if p["name"] == "项目 01")
        second = next(p for p in state["profiles"] if p["name"] == "项目 01 (2)")
        assert second["id"] != first["id"] and not second["running"]
        assert first["route"] == second["route"] == self.routes_by_name["本机线路"]
        self.nav("env")
        self.page.reload()
        expect(self.rows).to_have_count(10)
        assert len(self.clicks("launch")) == 1
        self.passed("download, restore preview, fresh identities and route reuse after reload")

    def windows(self):
        active = self.row("项目 01")
        with self.exchange("focus") as focused:
            self.op("focus", active).click()
        assert focused.value.ok
        self.op("close", active).click()
        expect(self.modal).to_be_visible()
        self.op("cancel", self.modal).first.click()
        assert not self.clicks("close")
        self.op("close", active).click()
        self.submit("close")
        expect(self.op("start", active)).to_be_enabled()
        for action in ("focus", "close"):
            assert self.clicks(action) == [{"op": action, "profile": self.profiles["项目 01"]}]
        self.passed("focus and confirmed close are scoped to the owned profile")

    def batch_and_preferences(self):
        self.nav("env")
        for label in ("项目 01", "项目 01 (2)"):
            self.row(label).locator(".rowbox").check()
        self.op("start", self.page.locator("#batch")).click()
        self.confirm.click()
        expect(self.row("项目 01 (2)")).to_contain_text("运行中")
        self.nav("settings")
        self.page.locator("#choice").select_option(value="edge")
        with self.exchange("browser") as rejected:
            self.op("browser").click()
        assert rejected.value.status == 400
        expect(self.page.locator("#notice")).to_contain_text("关闭")
        self.nav("env")
        self.page.locator("#status").select_option(value="on")
        expect(self.rows).to_have_count(2)
        self.page.locator("#all").check()
        if sys.platform == "win32":
            self.op("arrange").click()
            self.modal.locator('[name="layout"]').select_option("columns")
            arranged = self.submit("arrange")
            assert len(arranged["results"]) == 2 and all(r["ok"] for r in arranged["results"])
            self.passed("arrange only selected running environments")
            self.page.locator("#all").check()
        self.op("close", self.page.locator("#batch")).click()
        state = self.submit("close")
        assert len(state["results"]) == 2 and all(r["ok"] for r in state["results"])
        assert not any(p["running"] for p in state["profiles"])
        self.passed("running-only filter and confirmed batch close")
        self.nav("settings")
        self.page.locator("#choice").select_option(value="edge")
        with self.exchange("browser") as saved:
            self.op("browser").click()
        assert saved.value.ok
        state = saved.value.json()
        assert state["browserChoice"] == "edge"
        assert state["events"]
        assert all(
            marker not in entry["text"]
            for marker in ("workspace.test", "127.0.0.1", "192.0.2.17")
            for entry in state["events"]
        )
        self.page.reload()
        self.nav("settings")
        expect(self.page.locator("#choice")).to_have_value("edge")
        self.passed("browser preference guard and redacted activity history")

    def pagination(self):
        self.nav("env")
        self.op("new").click()
        self.modal.locator('[name="name"]').fill("页码")
        self.modal.locator('[name="group"]').fill("分页")
        self.modal.locator('[name="count"]').fill("26")
        self.submit("save")
        self.page.locator("#group").select_option(value="分页")
        expect(self.rows).to_have_count(25)
        self.op("next").click()
        expect(self.rows).to_have_count(1)
        self.page.locator("#query").fill("页码 15")
        expect(self.row("页码 15")).to_be_visible()
        self.nav("env")
        self.passed("page size and filter reset on 26 additional profiles")

    def batch_network(self):
        self.nav("proxy")
        self.op("import", self.page.locator("#primary")).click()
        self.modal.locator('[name="scheme"]').select_option("socks5")
        self.modal.locator('[name="rows"]').fill(f"测试备用 127.0.0.1:16003\n{OFFLINE}")
        self.confirm.click()
        expect(self.modal.locator("#routePlan")).to_contain_text("库中已有")
        expect(self.confirm).to_have_text("确认导入 1 条")
        state = self.submit("import")
        assert state["routes"][-1]["endpoint"] == "socks5://127.0.0.1:16003"
        before = len(self.clicks("verify"))
        self.op("verifyPage").click()
        self.op("cancel", self.modal).first.click()
        assert len(self.clicks("verify")) == before
        self.op("verifyPage").click()
        self.confirm.click()
        expect(self.row("测试备用")).to_contain_text("共 2 条线路")
        assert len(self.clicks("verify")) == before + 3
        self.page.locator("#status").select_option("bad")
        expect(self.rows).to_have_count(1)
        self.page.locator("#status").select_option("shared")
        expect(self.rows).to_have_count(2)
        self.snap("exit-checks")
        self.passed("bare endpoint import, batch verification consent, failure and shared exit filters")
        self.nav("env")
        self.page.locator("#group").select_option("分页")
        for name in ("页码 01", "页码 02"):
            self.row(name).locator(".rowbox").check()
        self.op("next").click()
        self.row("页码 26").locator(".rowbox").check()
        self.op("batchEdit").click()
        self.modal.locator('[name="group"]').fill("新项目")
        self.page.locator("#tagMode").select_option("add")
        self.modal.locator('[name="tags"]').fill("科研，常用,科研")
        self.page.locator("#pagesMode").select_option("replace")
        self.modal.locator('[name="urls"]').fill("https://example.org/project")
        self.page.locator("#allocation").select_option("spread")
        self.confirm.click()
        expect(self.modal.locator("#warning")).to_contain_text("选择线路")
        self.op("verifiedPool").click()
        expect(self.page.locator("#assignments")).to_contain_text("测试备用")
        self.snap("allocation")
        changed = self.submit("batchEdit")
        profiles = [p for p in changed["profiles"] if p["group"] == "新项目"]
        assert [p["name"] for p in profiles] == ["页码 01", "页码 02", "页码 26"]
        assert all(p["urls"] == ["https://example.org/project"] for p in profiles)
        assert [p["route"] for p in profiles] == [state["routes"][i]["id"] for i in [0, 2, 0]]
        self.passed("cross-page group, URL and verified proxy assignment with preview")
        assert all(p["tags"] == ["科研", "常用"] for p in profiles)
        self.page.reload()
        self.nav("backup")
        self.op("previewRecovery").click()
        expect(self.modal.locator(".review-list li")).to_have_count(3)
        expect(self.modal).to_contain_text("跟随系统")
        self.confirm.click()
        expect(self.modal).to_be_visible()
        self.modal.locator('[name="system"]').check()
        undone = self.submit("recover")
        assert undone["profiles"] == state["profiles"]
        self.op("previewRecovery").click()
        expect(self.confirm).to_have_text("确认重做")
        redone = self.submit("recover")
        assert redone["profiles"] == changed["profiles"]
        self.passed("reload, undo with explicit system network consent and redo across pages")
        self.nav("env")
        self.page.locator("#tag").select_option("常用")
        expect(self.rows).to_have_count(3)
        self.op("edit", self.row("页码 01")).click()
        self.modal.locator('[name="tags"]').fill('独立, <b>文字</b>')
        self.submit("save")
        self.page.reload()
        self.page.locator("#query").fill("独立")
        expect(self.rows).to_have_count(1)
        expect(self.rows).to_contain_text("<b>文字</b>")
        self.passed("tag changes persist and support exact filtering, search and safe rendering")
        self.nav("settings")
        self.op("networkGuard").click()
        expect(self.modal).to_contain_text("api.ipify.org")
        assert self.submit("networkGuard")["requireExit"]
        self.page.reload()
        expect(self.page.locator("#advice")).to_contain_text("启动保护已开启")
        self.page.locator("#group").select_option("分页")
        launches = len(self.clicks("launch"))
        self.op("start", self.row("页码 03")).click()
        expect(self.page.locator("#notice")).to_contain_text("先绑定代理")
        assert len(self.clicks("launch")) == launches
        self.page.locator("#group").select_option("新项目")
        with self.exchange("start") as started:
            self.op("start", self.row("页码 02")).click()
        assert started.value.ok
        assert self.clicks("verify")[-1]["endpoint"] == state["routes"][2]["endpoint"]
        assert self.clicks("launch")[-1]["profile"] == profiles[1]["id"]
        self.passed("persisted startup guard blocks unbound profiles and verifies bound routes again")

    def popup(self):
        row = self.row("页码 02")
        for confirm in (False, True):
            self.op("focus", row).click()
            self.op("dismiss", self.modal).click()
            expect(self.modal).to_contain_text("页码 02")
            if not confirm:
                self.op("cancel", self.modal).first.click()
                assert not self.clicks("dismiss")
            else:
                result = self.submit("dismiss")
                assert result["results"][0]["ok"]
                assert len(self.clicks("dismiss")) == 1
        expect(row).to_contain_text("运行中")
        self.op("close", row).click()
        assert self.submit("close")["results"][0]["ok"]
        self.passed("modal close requires separate confirmation and leaves the workspace open")

    def discover(self):
        self.nav("proxy")
        for accept in (False, True):
            self.op("import", self.page.locator("#primary")).click()
            self.op("discoverLocal").click()
            expect(self.modal).to_contain_text("16004")
            expect(self.modal.locator('input[type="checkbox"]')).to_have_count(1)
            if not accept:
                self.op("cancel", self.modal).first.click()
                expect(self.rows).to_have_count(3)
            else:
                state = self.submit("import")
                assert len(state["routes"]) == 4
                assert state["routes"][-1]["endpoint"] == "http://127.0.0.1:16004"
        self.passed("local proxy preview excludes duplicates and only saves after confirmation")

    def policies(self):
        self.nav("proxy")
        self.page.locator("#query").fill("16004")
        self.op("routePolicy").click()
        self.modal.locator('[name="group"]').fill("临时代理")
        self.modal.locator('[name="expires"]').fill("2020-02-29")
        saved = self.submit("routePolicy")
        assert saved["routes"][-1]["group"] == "临时代理"
        self.page.reload()
        self.nav("proxy")
        self.page.locator("#group").select_option("临时代理")
        self.page.locator("#status").select_option("expired")
        expect(self.rows).to_have_count(1)
        expect(self.op("check", self.rows)).to_be_disabled()
        self.op("editRoute", self.rows).click()
        self.modal.locator('[name="expires"]').fill("")
        self.modal.locator('[name="disabled"]').check()
        self.submit("editRoute")
        self.page.locator("#status").select_option("disabled")
        expect(self.rows).to_have_count(1)
        self.snap("expiry")
        self.passed("proxy policy, grouping, expiry, disable, reload and filtering")
        self.nav("proxy")
        self.page.locator("#query").fill("16001")
        # Exercise only the proxy interval. Leave native page timers and the Playwright clock alone.
        self.page.evaluate("""() => {
            const schedule = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
            window.setInterval = (fn, ms, ...args) => {
                const id = schedule(fn, ms, ...args);
                if (ms === 300000) window.qaMonitor = {id, fn};
                return id;
            };
            window.clearInterval = id => {
                if (window.qaMonitor?.id === id) window.qaMonitor = null;
                clear(id);
            };
        }""")
        checks = len(self.clicks("check"))
        self.op("monitor").click()
        self.confirm.click()
        expect(self.op("monitor")).to_have_text("停止定时检查")
        expect(self.rows).to_contain_text("TCP")
        with self.exchange("check") as scheduled:
            self.page.evaluate("() => window.qaMonitor.fn()")
        assert scheduled.value.ok
        expect(self.rows).to_contain_text("TCP")
        self.op("monitor").click()
        expect(self.op("monitor")).to_have_text("定时检查")
        assert self.page.evaluate("() => window.qaMonitor === null")
        assert len(self.clicks("check")) == checks + 2
        self.passed("monitor checks only selected page and stops on request")
        self.nav("env")
        self.page.locator("#group").select_option("分页")
        self.op("selectWorkspace").click()
        expect(self.page.locator("#batch")).to_contain_text("已选 23 项")
        self.passed("workspace selection includes all members of a filtered group")
        self.nav("backup")
        self.op("previewRecovery").click()
        undone = self.submit("recover")
        assert undone["recovery"]["redoCount"] == 1
        self.op("otherRecovery").click()
        expect(self.confirm).to_have_text("确认撤销")
        self.modal.locator('[name="system"]').check()
        second = self.submit("recover")
        assert second["recovery"]["redoCount"] == 2
        self.op("previewRecovery").click()
        self.submit("recover")
        self.op("otherRecovery").click()
        expect(self.confirm).to_have_text("确认重做")
        self.submit("recover")
        self.passed("multi-step history supports explicit direction changes")

    def run(self):
        self.start()
        self.routes()
        self.verify_and_edit()
        self.bind_and_start()
        self.copies_and_groups()
        self.templates()
        self.backup()
        self.windows()
        self.batch_and_preferences()
        self.narrow()
        self.pagination()
        self.batch_network()
        self.popup()
        self.discover()
        self.policies()
