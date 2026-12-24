"""Run from the web repository root with Playwright and its WebKit installed."""
import asyncio
import json
import re
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.async_api import async_playwright, expect


@contextmanager
def site():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=Path.cwd()))
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()


def document(path, **fields):
    return {"name": "projects/fixture/databases/(default)/documents/" + path,
            "fields": {k: {"booleanValue": v} if isinstance(v, bool) else {"stringValue": v}
                       for k, v in fields.items()}}


async def exercise(browser, origin, native):
    ctx = await browser.new_context(locale="ru-RU", viewport={"width": 390, "height": 844},
                                    service_workers="block")
    page = await ctx.new_page()
    errors, unexpected, catalog_roles = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    await ctx.add_init_script("""
      localStorage.setItem('jk2_rt','admin-refresh');
      localStorage.setItem('jk2_anon_rt','owner-refresh');
      localStorage.setItem('jk2_lang','ru');
    """ + ("""window.Capacitor = {isNativePlatform:()=>true, getPlatform:()=>'ios',
                                    registerPlugin:()=>({isAvailable:async()=>({available:false})})};""" if native else ""))
    catalog = asyncio.Event()
    auth = asyncio.Event()
    came_for_catalog = asyncio.Event()
    is_failure = False
    no_index = False
    signed_in = []
    private_reads = []
    thumb = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='

    async def route_request(route):
        req = route.request
        url = urlsplit(req.url)
        path = url.path
        async def send(value, status=200):
            await route.fulfill(status=status, json=value)
        if url.hostname == "127.0.0.1":
            if path.startswith('/models/'):
                return await send({}, 404)
            return await route.continue_()
        if url.hostname == "securetoken.googleapis.com":
            refresh = parse_qs(req.post_data or "")["refresh_token"][0]
            assert refresh in ("admin-refresh", "owner-refresh")
            if refresh.startswith("admin"):
                await auth.wait()
            uid = refresh.split("-")[0]
            return await send(dict(id_token=uid, refresh_token=refresh, user_id='Tr0dEgYZr0RljJP81rY8ELsTTUq2' if uid=='admin' else uid, expires_in="3600"))
        if url.hostname == "identitytoolkit.googleapis.com":
            if path.endswith(":lookup"):
                return await send({"users":[{"localId":"owner", "email":"tester@example.com", "emailVerified":True}]})
            if path.endswith(":signInWithPassword"):
                signed_in.append(req.post_data_json["email"])
                return await send(dict(idToken="owner", refreshToken="owner-refresh", localId="owner", expiresIn="3600"))
        if url.hostname == "firestore.googleapis.com" and req.method == "GET":
            if path.endswith("/jk2_clients"):
                assert req.headers.get("authorization") == "Bearer admin"
                if no_index:
                    return await send({"error":{"message":"Unavailable"}},503)
                if parse_qs(url.query).get("pageToken") == ["second"]:
                    return await send({"documents":[document("jk2_clients/owner",owner="owner",
                                                              email="tester@example.com",verified=True)]})
                return await send({"documents":[document("jk2_clients/another",owner="another",
                                                          email="hidden@example.com",verified=False)],
                                   "nextPageToken":"second"})
            fields = set(parse_qs(url.query).get("mask.fieldPaths", []))
            if path.endswith("/jk2_stones") and {"name", "owner"} <= fields and not fields & {"thumb", "contacts"}:
                assert req.headers.get("authorization") == "Bearer admin"
                return await send({"documents":[
                    document("jk2_stones/old",mode="fc",owner="another",g="ambiguous"),
                    document("jk2_stones/holder",jk="L29",shopState="sold",g="ambiguous"),
                    document("jk2_stones/unlinked",jk="L30",shopState="sold",g="ambiguous"),
                    document("jk2_stones/side",of="new",mode="fc",owner="owner"),
                    dict(document("jk2_stones/new",mode="path",catalogId="holder",g="ambiguous",owner="owner"),
                         createTime="2026-12-19T22:02:12Z")]})
            if path.endswith("/jk2_stones"):
                is_admin = req.headers.get("authorization") == "Bearer admin"
                catalog_roles.append(is_admin)
                came_for_catalog.set()
                await catalog.wait()
                if is_failure:
                    return await send({"error":{"message":"Unavailable"}},503)
                docs = [document("jk2_stones/inventory", thumb=thumb, shopState="sold", **({"name":"L29"} if is_admin else {})),
                        document("jk2_stones/stone", mode="fc", owner="owner", thumb=thumb),
                        document("jk2_stones/other", mode="fc", owner="another", thumb=thumb)]
                return await send({"documents":docs})
            if path.endswith("/jk2_private/stone"):
                private_reads.append(req.headers.get("authorization"))
                return await send(document("jk2_private/stone",owner="owner",recipient="",profile=json.dumps({"name":"Сергей"})))
            if path.endswith("/jk2_clients/owner"):
                return await send(document("jk2_clients/owner",owner="owner",email="tester@example.com",verified=True))
            if path.endswith("/profile/birth"):
                return await send({},404)
            if path.endswith("/stones"):
                return await send({"documents":[]})
        if url.hostname in ("firestore.googleapis.com","identitytoolkit.googleapis.com"):
            unexpected.append(f"{req.method} {path}")
        return await route.abort()

    await ctx.route("**/*",route_request)
    try:
        await page.goto(origin+"/scan.html",wait_until="domcontentloaded")
        await page.wait_for_function("document.getElementById('nLive').onclick !== null")
        await page.locator("#nLive").click()
        await expect(page.locator("#lvMine")).to_contain_text("Загружаю")
        await page.locator("#lvAccountMenu summary").click()
        await expect(page.locator("#jkAccount")).to_contain_text("tester@example.com")
        auth.set()
        await asyncio.wait_for(came_for_catalog.wait(),8)
        assert catalog_roles == [True], catalog_roles
        catalog.set()
        await expect(page.locator("#lvMine .mine")).to_have_count(1)
        await expect(page.locator("#lvMine .mine b")).to_have_text("Сергей")
        await page.locator("#nColl").click()
        await expect(page.locator("#grid [data-id=inventory] b")).to_have_text("L29")
        await page.locator("#activityBtn").click()
        await expect(page.locator("#jkEvents .row")).to_have_count(2)
        first = page.locator("#jkEvents .row").first
        for value in ("L29","03:32","tester@example.com"):
            await expect(first).to_contain_text(value)
        await expect(page.locator("#jkActivity")).not_to_contain_text("hidden@example.com")
        await expect(page.locator("#jkActivity details")).to_contain_text("L30")
        await expect(page.locator("#jkActivity details")).not_to_contain_text("L29")
        await page.locator("#jkFilter").fill("L29")
        await expect(page.locator("#jkEvents .row")).to_have_count(1)
        no_index = True
        await page.locator("#jkReload").click()
        await expect(page.locator("#jkReport [role=alert]")).to_be_visible()
        await expect(page.locator("#jkEvents .row")).to_have_count(2)
        await expect(page.locator("#jkActivity")).not_to_contain_text("tester@example.com")
        no_index = False
        await page.locator("#jkDone").click()
        await expect(page.locator("#jkActivity")).to_have_count(0)
        await page.locator("#activityBtn").click()
        await expect(page.locator("#jkEvents .row").first).to_contain_text("tester@example.com")
        await page.locator("#jkDone").click()
        await expect(page.locator("#jkActivity")).to_have_count(0)
        await page.locator("#search").fill("L29")
        await expect(page.locator("#grid .card")).to_have_count(1)
        await page.locator("#nLive").click()
        await page.locator("#roleBuyer").click()
        await expect(page.locator("#roleBuyer")).to_have_attribute("aria-pressed","true")
        await expect(page.locator("#lvMine .mine b")).to_have_text("Сергей")
        await expect(page.locator("#nColl")).to_be_hidden()
        await expect(page.locator("#activityBtn")).to_be_hidden()
        await page.evaluate("document.getElementById('activityBtn').click()")
        await expect(page.locator("#jkActivity")).to_have_count(0)
        await page.locator("#lvMine .mine").click()
        await expect(page.locator("#mOpen")).to_be_visible()
        await page.locator("#mOpen").click()
        await expect(page.locator("#sheet")).to_have_class(re.compile(r"\bfc\b"))
        paper = page.locator("#sheet .fc-paper")
        await expect(paper.locator(".fc-gua i")).to_have_count(6)
        await expect(paper.locator(".fc-pred")).to_have_text(re.compile(r"\S"))
        await expect(paper).not_to_contain_text(re.compile(r"\d|счастливые числа", re.I))
        await expect(page.locator("#sheet .fc-word b")).to_have_text(re.compile(r"\S"))
        await page.evaluate("document.getElementById('nLive').click()")
        await page.locator("#jkEmailLogin").click()
        await expect(page.locator("#jkEmailAddress")).to_be_editable()
        await page.locator("#jkEmailAddress").fill("tester@example.com")
        await page.locator("#jkEmailPassword").fill("test-password")
        page.on("dialog",lambda dialog: dialog.accept())
        await page.locator("#jkEmailForm button[type=submit]").click()
        await expect(page.locator("#jkEmailForm")).to_have_count(0)
        assert signed_in == ["tester@example.com"], signed_in
        assert catalog_roles[-1] is False and "Bearer owner" in private_reads
        is_failure = True
        await page.locator("#roleAdmin").click()
        await expect(page.locator("#mineRetry")).to_be_visible()
        is_failure = False
        await page.locator("#mineRetry").click()
        await expect(page.locator("#lvMine .mine b")).to_have_text("Сергей")
        await page.locator("#lvMine .mine").click()
        await page.locator("#mOpen").click()
        await expect(page.locator("#sheet")).to_have_class(re.compile(r"\bfc\b"))
        assert await page.evaluate("localStorage.getItem('jk2_anon_uid')") == "owner"
        assert not unexpected, unexpected
        assert not errors, errors
    finally:
        await ctx.close()


async def main():
    with site() as origin:
        async with async_playwright() as pw:
            async with await pw.webkit.launch() as browser:
                for native in (False, True):
                    await exercise(browser, origin, native)
                    print("Passed:", "iOS app interface" if native else "browser", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
