"""Local UI exercise. Intercept all Firebase calls, including every write."""
import asyncio
import json
import os
from pathlib import Path
import re
import runpy
from urllib.parse import urlsplit
from playwright.async_api import async_playwright, expect

helpers = runpy.run_path(str(Path(__file__).with_name("owner-views.py")))
site, document = helpers["site"], helpers["document"]
STAMP = "2026-12-20T12:00:00.000000Z"
THUMB = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="


async def exercise(browser, origin, native=False):
    filename = "index.html" if native else "scan.html"
    uid = re.search("const ADMIN_UID = '([^']+)'", Path(filename).read_text())[1]
    ctx = await browser.new_context(locale="ru-RU", viewport={"width":390,"height":844}, service_workers="block")
    page = await ctx.new_page()
    page.set_default_timeout(9000)
    await ctx.add_init_script("""localStorage.setItem("jk2_rt","test"); localStorage.setItem("jk2_lang","ru");""" +
                              ("""window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'ios',
                              registerPlugin:()=>({isAvailable:async()=>({available:false})})}""" if native else ""))
    authorized = False
    errors, commits = [], []
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.on("dialog",lambda d:d.accept("Recovered" if d.type=="prompt" else None))
    def doc(key, **fields):
        return dict(document(key,**fields),updateTime=STAMP)
    catalog = [
        doc("jk2_stones/catalog",name="PW3",thumb=THUMB,g="AAAAAA==",buy="love"),
        doc("jk2_stones/live",catalogId="catalog",thumb=THUMB,g="AAAAAA==",mode="path",owner="customer"),
        doc("jk2_stones/side",of="live",thumb=THUMB,g="AACAPw==",mode="path",owner="customer"),
        doc("jk2_stones/single",thumb=THUMB,g="AAAAQA==",mode="path",owner="customer",G="10",n="300")]
    private = doc("jk2_private/live",owner="customer",profile=json.dumps({"name":"Private","custom":"keep"}))
    archive = doc("stones/one",name="Old stone",coverImage=THUMB)

    async def intercept(route):
        req=route.request
        url=urlsplit(req.url)
        path=url.path
        if url.hostname=="127.0.0.1":
            if path.startswith("/models/"):
                return await route.fulfill(status=404,json={})
            return await route.continue_()
        if url.hostname=="securetoken.googleapis.com":
            return await route.fulfill(json=dict(id_token="test",user_id=uid if authorized else "someone-else",
                                                  refresh_token="test",expires_in="3600"))
        if url.hostname!="firestore.googleapis.com":
            return await route.abort()
        if req.method=="GET" and path.endswith("/jk2_stones"):
            return await route.fulfill(json={"documents":catalog})
        assert authorized and req.headers.get("authorization")=="Bearer test"
        if req.method=="GET":
            if path.endswith("/stones"):
                return await route.fulfill(json={"documents":[archive]})
            if path.endswith("/jk2_clients"):
                return await route.fulfill(json={"documents":[doc("jk2_clients/customer",owner="customer",
                    verified=True,email="owner@example.org"),doc("jk2_clients/second",owner="second",
                    verified=True,email="second@example.org")]})
            if "/jk2_private/" in path:
                return await route.fulfill(json=private)
            if path.endswith("/jk2_patches/single"):
                return await route.fulfill(json=doc("jk2_patches/single",idx="AAAA",p="AQAB",sc="AAAB"))
        if req.method=="POST" and path.endswith(":commit"):
            writes=req.post_data_json["writes"]
            commits.append(writes)
            assert "/jk2_adminlog/" in writes[-1]["update"]["name"]
            for w in writes[:-1]:
                if "update" not in w:
                    assert "verify" in w and w["currentDocument"]=={"updateTime":STAMP}
                    continue
                key=w["update"]["name"].split("/documents/")[1]
                target=next((d for d in catalog+[private,archive] if d["name"].endswith("/"+key)),None)
                if target:
                    assert w["currentDocument"]=={"updateTime":STAMP}
                    target["fields"].update(w["update"]["fields"])
                else:
                    assert w["currentDocument"]=={"exists":False}
                    if key.startswith("jk2_stones/"):
                        catalog.append(dict(w["update"],updateTime=STAMP))
            return await route.fulfill(json={"writeResults":[{} for w in writes]})
        errors.append((req.method,path))
        await route.abort()

    await ctx.route("**/*",intercept)
    uri=origin+"/"+filename+"?view=admin&venue=fish"
    try:
        await page.goto(uri,wait_until="domcontentloaded")
        await expect(page.locator("#toast")).to_contain_text("Войди как администратор")
        await expect(page.locator("#nColl")).to_be_hidden()
        assert not commits
        authorized=True
        await page.goto(uri,wait_until="domcontentloaded")
        await expect(page.locator("#superRole")).to_be_visible()
        await page.locator("#grid [data-id=catalog]").click()
        await page.locator("#cardActiveMode [data-manage]").click()
        await expect(page.locator("#cliTransferTo")).to_be_visible()
        await expect(page.locator("#cliReset")).to_be_visible()
        await expect(page.locator("#cliMode option")).to_have_count(6)
        await page.locator("#cliMode").select_option("mem")
        await page.locator("#cliModeSave").click()
        await page.locator("#amName").fill("Memorial")
        await page.locator("#amSave").click()
        await expect(page.locator("#toast")).to_contain_text("дату кончины")
        assert not commits
        await page.locator("#amDday").fill("2020-02-01")
        await page.locator("#amSave").click()
        await expect(page.locator("#grid [data-id=catalog]")).to_contain_text("Память")
        assert len(commits)==1 and len(commits[0])==4
        assert all(w["updateMask"]["fieldPaths"]==["mode"] for w in commits[0][:2])
        assert "Memorial" not in json.dumps(catalog)
        saved=json.loads(private["fields"]["profile"]["stringValue"])
        assert saved["custom"]=="keep" and saved["name"]=="Private"
        assert saved["memorial"]["name"]=="Memorial"
        await page.locator("#grid [data-id=catalog]").click()
        await page.locator("#edit").click()
        await expect(page.locator("#fActiveMode [data-live-mode]")).to_contain_text("Память")
        await page.locator("#filmControls [data-film]").select_option("other")
        await page.locator("#filmControls [data-video-url]").fill("https://unrelated.invalid/video/test.mp4")
        await page.locator("#btnSave").click()
        await expect(page.locator("#toast")).to_contain_text("jadekey.tech")
        assert len(commits)==1
        await page.locator("#filmControls [data-film]").select_option("birkin.mp4")
        await page.locator("#btnSave").click()
        await expect(page.locator("#vColl")).to_be_visible()
        assert catalog[0]["fields"]["filmPath"]["stringValue"]=="birkin.mp4"
        assert "buy" not in commits[1][0]["update"]["fields"]
        await page.locator("#noCard").click()
        await expect(page.locator("#grid .card")).to_have_count(1)
        await page.locator("#grid [data-id=single]").click()
        await page.locator("#sheet [data-manage]").click()
        await expect(page.locator("#cliReset")).to_be_hidden()
        await page.locator("#jkRecover").click()
        await expect(page.locator("#fName")).to_have_value("Recovered")
        await expect(page.locator("#fActiveMode [data-live-mode]")).to_contain_text("Путь")
        assert catalog[3]["fields"]["catalogId"]["stringValue"]=="restored_single"
        assert not {"owner","claim","profile","buy","mode"}.intersection(catalog[-1]["fields"])
        await page.locator("#btnCancel").click()
        await page.locator("#noCard").click()
        await page.locator("#legacyGrid button").first.click()
        await page.locator("#archiveName").fill("Updated")
        await page.locator("#archiveMode").select_option("mem")
        await page.locator("#archiveVideo [data-film]").select_option("fish-morjim.mp4")
        await page.locator("#archiveSave").click()
        await expect(page.locator("#legacyGrid")).to_contain_text("Updated")
        assert set(commits[-1][0]["update"]["fields"])=={"name","buy","filmPath"}
        assert len(commits)==4 and not errors, errors
        print("Passed account check, six modes, private profile, movie, recovery and archive",filename)
    finally:
        await ctx.close()


async def main():
    with site() as origin:
        async with async_playwright() as pw:
            executable=os.environ.get("CHROMIUM_PATH")
            async with await (pw.chromium.launch(executable_path=executable) if executable else pw.webkit.launch()) as browser:
                await exercise(browser, origin, native=os.environ.get("CHECK_NATIVE")=="1")


if __name__=="__main__":
    asyncio.run(main())
