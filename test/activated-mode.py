"""Regression test for PW catalog / activation mode editing. No live service calls."""
import asyncio
import os
import runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright, expect

helpers = runpy.run_path(str(Path(__file__).with_name('owner-views.py')))
site, document = helpers['site'], helpers['document']


async def exercise(browser, origin, legacy=False):
    ctx = await browser.new_context(locale="ru-RU", viewport={"width": 390, "height": 844}, service_workers="block")
    page = await ctx.new_page()
    page.set_default_timeout(6000)
    await ctx.add_init_script("localStorage.setItem('jk2_rt','test');localStorage.setItem('jk2_lang','ru')")
    errors, commits, patches = [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    mode, conflict = "love", False
    purchase = "love"
    stamp = "2026-12-01T11:00:00Z"

    def record(key, **kw):
        return dict(document("jk2_stones/" + key, **kw), updateTime=stamp)

    async def route_request(route):
        nonlocal mode, purchase
        request = route.request
        url = urlsplit(request.url)
        path = url.path
        if url.hostname == "127.0.0.1":
            if path.startswith("/models/"):
                return await route.fulfill(status=404, json={})
            return await route.continue_()
        if url.hostname == "securetoken.googleapis.com":
            return await route.fulfill(json={"id_token":"test","user_id":"Tr0dEgYZr0RljJP81rY8ELsTTUq2", "refresh_token":"test", "expires_in":"3600"})
        if url.hostname != "firestore.googleapis.com":
            return await route.abort()
        if request.headers.get("authorization") != "Bearer test" and not (request.method == "GET" and path.endswith(("/stones", "/jk2_stones"))):
            errors.append("wrong role " + path)
            return await route.abort()
        if request.method == "GET" and path.endswith("/jk2_stones"):
            return await route.fulfill(json={"documents":[
                record("cat3",name="PW3",g="AAAAAA==",buy="love"),
                record("cat32",name="PW32",g="AACAPw==",buy="love"),
                record("cat30",name="PW30",g="AAAAQA==",buy=purchase),
                record("live3",catalogId="cat3",g="AAAAAA==",mode=mode,owner="test03"),
                record("back3",of="live3",mode=mode,owner="test03"),
                record("live32",catalogId="cat32",g="AACAPw==",mode="love",owner="test32")]})
        if request.method == "GET" and path.endswith("/jk2_clients"):
            return await route.fulfill(json={"documents":[
                document("jk2_clients/test03", owner="test03", email="test@example.org",verified=True)]})
        if request.method == "GET" and "/jk2_private/" in path:
            return await route.fulfill(json=document("jk2_private/fixture",profile="{}"))
        if request.method == "GET" and path.endswith("/stones"):
            return await route.fulfill(json={"documents":[]})
        if request.method == "POST" and path.endswith(":commit"):
            writes = request.post_data_json["writes"]
            if writes[0]["update"]["name"].endswith(("/cat3","/cat30")):
                assert len(writes)==2 and "/jk2_adminlog/" in writes[-1]["update"]["name"]
                assert writes[0]["currentDocument"]=={"updateTime":stamp}
                fields=writes[0]["update"]["fields"]
                if writes[0]["update"]["name"].endswith("/cat30"):
                    purchase=fields["buy"]["stringValue"]
                else:
                    patches.append(fields)
                return await route.fulfill(json={})
            commits.append(writes)
            if conflict:
                return await route.fulfill(status=409,json={"error":{"message":"FAILED_PRECONDITION"}})
            mode = writes[0]["update"]["fields"]["mode"]["stringValue"]
            return await route.fulfill(json={"writeResults":[{"updateTime":stamp} for w in writes]})
        errors.append((request.method, path))
        await route.abort()

    await ctx.route("**/*", route_request)
    try:
        await page.goto(origin+"/scan.html", wait_until="domcontentloaded")
        await page.locator("#nColl").click()
        await page.locator("#grid [data-id=cat3]").click()
        if not legacy:
            await expect(page.locator("#cardActiveMode [data-live-mode]")).to_contain_text("Love")
        await page.locator("#edit").click()
        if legacy:
            await expect(page.locator("#fBuy")).to_be_disabled()
        else:
            await expect(page.locator("#fBuy")).to_be_hidden()
            await page.locator("#fActiveMode [data-live-mode]").click()
            await expect(page.locator("#sheet .sh-name")).to_have_text("PW3")
            await page.locator("#cliMode").select_option("path")
            await page.locator("#cliModeSave").click()
            await expect(page.locator("#fActiveMode [data-live-mode]")).to_contain_text("Путь")
            await page.locator("#btnSave").click()
            await expect(page.locator("#grid [data-id=cat3]")).to_be_visible()
            assert len(patches) == 1 and not {"buy", "mode", "owner"}.intersection(patches[0])
            await page.locator("#grid [data-id=cat3]").click()
            await page.locator("#cardActiveMode [data-live-mode]").click()
            await expect(page.locator("#cliMode")).to_have_value("path")
            conflict = True
            await page.locator("#cliMode").select_option("luna")
            await page.locator("#cliModeSave").click()
            await expect(page.locator("#cliModeSave")).to_be_enabled()
            assert mode == "path" and len(commits)==2
            conflict = False
            await page.locator("#cliCancelMode").click()
            await page.locator("#grid [data-id=cat30]").click()
            await expect(page.locator("#cardActiveMode [data-live-mode]")).to_have_count(0)
            await page.locator("#edit").click()
            await expect(page.locator("#fBuy")).to_be_visible()
            await expect(page.locator("#fBuy")).to_be_enabled()
            await expect(page.locator("#fBuy")).to_have_value("love")
            await page.locator("#fBuy").select_option("path")
            await page.locator("#fName").fill("PW30")
            await expect(page.locator("#fBuy")).to_have_value("path")
            await page.locator("#btnSave").click()
            await expect(page.locator("#grid [data-id=cat3]")).to_contain_text("Путь")
            assert purchase == "path"
            await page.goto(origin + "/scan.html?edit=PW3", wait_until="domcontentloaded")
            await expect(page.locator("#fName")).to_have_value("PW3")
            await expect(page.locator("#newShotHint")).to_be_hidden()
            await page.locator("#fActiveMode [data-activation]").click()
            await expect(page.locator("#jkReport")).to_contain_text("test@example.org")
            await expect(page.locator("#jkReport")).not_to_contain_text("PW32")
            await page.locator("#jkReload").click()
            await expect(page.locator("#jkReport strong")).to_have_text("PW3")
            await page.locator("#jkDone").click()
            await expect(page.locator("#jkActivity")).to_have_count(0)
            await expect(page.locator("#fMail")).to_have_value("")
            await expect(page.locator("#fActiveMode [data-live-mode]")).to_contain_text("Путь")
            await expect(page.locator("#fBuy")).to_be_hidden()
            assert len(commits) == 2 and len(patches) == 1
        await page.locator("#btnCancel").click()
        await page.locator("#clientsBtn").click()
        await page.locator("#cliSearch").fill("test03")
        await page.locator('#cliRows [data-uid="test03"]').click()
        await expect(page.locator("#sheet [data-stone] b")).to_have_text("PW3")
        await page.locator("#sheet [data-stone]").click()
        await page.locator("#cliMode").select_option("tal")
        await page.locator("#cliModeSave").click()
        await expect(page.locator("#sheet [data-stone] small")).to_have_text("Талисман")
        assert mode == 'tal'
        assert len(commits)==(1 if legacy else 3)
        for writes in commits:
            assert len(writes)==3
            assert [x["update"]["name"].split("/")[-1] for x in writes[:2]]==["live3","back3"]
            assert "/jk2_adminlog/" in writes[-1]["update"]["name"]
            for w in writes[:2]:
                assert w["updateMask"]["fieldPaths"]==["mode"] and list(w["update"]["fields"])==["mode"]
                if not legacy:
                    assert w["currentDocument"]=={"updateTime":stamp}
        if not legacy:
            await page.evaluate("localStorage.setItem('jk2_buyer_preview','1')")
            await page.goto(origin + "/scan.html?edit=PW3", wait_until="domcontentloaded")
            await expect(page.locator("#toast")).to_contain_text("Войди как администратор")
            await expect(page.locator("#fName")).to_be_hidden()
            await expect(page.locator("[data-live-mode]")).to_have_count(0)
        assert not errors, errors
    finally:
        await ctx.close()


async def main():
    with site() as origin:
        async with async_playwright() as pw:
            executable = os.getenv("CHROMIUM_PATH")
            async with await (pw.chromium.launch(executable_path=executable) if executable else pw.webkit.launch()) as browser:
                await exercise(browser, origin, legacy=os.getenv("TEST_OLD_MODE")=="1")
                print("Passed mode check")

if __name__ == "__main__":
    asyncio.run(main())
