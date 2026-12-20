"""Run from the site root. No real accounts, video upload or Firestore traffic."""
import asyncio
import runpy
from urllib.parse import urlsplit, parse_qs

from playwright.async_api import async_playwright, expect

site = runpy.run_path('test/owner-views.py')['site']
FRONT = '9hN46rNP7D1S7PjxuXDr'
BACK = 'iJ44PUSQtAdz0unBEsq9'
FISH = 'SKsx7WT8wfBnEO6C8mRU'
BIRKIN = 'ThMrbD2xV8fyHkuleI4j'


async def exercise(browser, origin):
    page = await browser.new_page(locale='en-US', viewport={'width':390, 'height':844})
    requests, errors = [], []
    page.on('pageerror', lambda err: errors.append(str(err)))
    gate = asyncio.Event()
    failed = True

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.scheme in ('data', 'blob'):
            return await route.continue_()
        if url.hostname == '127.0.0.1':
            if url.path.endswith(('.onnx', '.wasm')):
                errors.append('unexpected model download')
                return await route.abort()
            return await route.continue_()
        if url.hostname == 'firestore.googleapis.com' and url.path.endswith('/jk2_stones'):
            requests.append(route.request)
            await gate.wait()
            if failed:
                return await route.fulfill(status=503, json={'error':{'message':'Unavailable'}})
            docs = [{'name':'test/'+FRONT, 'fields':{}},
                    {'name':'test/'+FISH, 'fields':{}},
                    {'name':'test/'+BACK, 'fields':{'of':{'stringValue': FRONT}}}]
            return await route.fulfill(json={'documents':docs})
        errors.append(url.hostname)
        await route.abort()

    await page.route('**/*', intercept)
    await page.goto(origin+'/scan.html?venue=jardin&test', wait_until='domcontentloaded')
    await page.wait_for_function('!!window.JKL')
    # Exercise the scan button and its delayed first read, independent of model accuracy.
    await page.evaluate("""() => {
      const c=document.createElement('canvas');c.width=600;c.height=800;
      const paint=()=>{const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,600,800);
        g.fillStyle='#225ab5';g.fillRect(180,280,240,240)};
      paint(); setInterval(paint,80);
      Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices),'getUserMedia',
        {configurable:true,value:async()=>c.captureStream(12)});
      window.JardinStone={match:()=> 'iJ44PUSQtAdz0unBEsq9'};
    }""")
    await page.locator('#shutter').click()
    await expect(page.locator('#msgS')).to_have_text('Loading the catalog…')
    assert len(requests)==1 and 'authorization' not in requests[0].headers
    assert 'thumb' not in parse_qs(urlsplit(requests[0].url).query)['mask.fieldPaths']
    await expect(page.locator('#chip')).not_to_have_class('chip ok')
    await expect(page.locator('#sheet.on')).to_have_count(0)
    gate.set()
    await expect(page.locator('#retryScan')).to_be_visible()
    await expect(page.locator('#sheet')).to_contain_text('Catalog unavailable')
    assert len(requests)==1
    failed=False
    await page.locator('#retryScan').click()
    await expect(page.locator('#jardin')).to_be_visible()
    await expect(page.locator('#activateFoundStone')).to_have_count(0)
    assert len(requests)==2
    film = page.locator('#jardin video')
    await expect(film).to_have_attribute('src', './video/jardin-ulysse.mp4')
    await page.locator('#jardinClose').click()
    # The detected face takes precedence over the venue in the URL.
    await page.evaluate('''id => {
      window.JardinStone = {match:()=>null};
      window.FishStone = {match:()=>id};
    }''', FISH)
    await page.locator('#shutter').click()
    await expect(film).to_have_attribute('src', './video/fish-morjim.mp4?v=crab2')
    await expect(film).to_have_attribute('aria-label', 'Fish · Morjim Beach')
    await expect(page.locator('#activateFoundStone')).to_have_count(0)
    await page.locator('#jardinClose').click()
    # Full recognition must agree, and sold records must never trigger a film.
    await page.evaluate('''id => JKL.showFound({state:'found',stone:{id,contacts:{},thumb:'',
       shopState:'sold'},res:{ratio:.79,inl:[1]}})''', FISH)
    await expect(page.locator('#jardin')).not_to_be_visible()
    await page.evaluate('''id => JKL.showFound({state:'found',stone:{id,contacts:{},thumb:''},
       res:{ratio:.79,inl:[1]}})''', FISH)
    await expect(film).to_have_attribute('src', './video/fish-morjim.mp4?v=crab2')
    await page.locator('#jardinClose').click()
    # The Birkin clip uses full recognition, even when the guest catalog omits names.
    await page.evaluate("""id => JKL.showFound({state:'found',stone:{id,thumb:''}})""", BIRKIN)
    await expect(film).to_have_attribute('src', './video/birkin.mp4')
    await expect(film).to_have_attribute('aria-label', 'JadeKey · Birkin')
    await page.locator('#jardinClose').click()
    for state, stone in [('found', {'id':'other','name':'Биркин'}), ('unsure', {'id':BIRKIN}),
                         ('found', {'id':BIRKIN,'consumed':True}), ('found', {'id':BIRKIN,'shopState':'sold'})]:
        await page.evaluate("""([state,s]) => JKL.showFound({state,stone:{thumb:'',contacts:{},...s},
          res:{ratio:.4,inl:[1]}})""", [state, stone])
        await expect(page.locator('#jardin')).not_to_be_visible()
    await page.evaluate("""() => JKL.showFound({state:'found',stone:{id:'other',
       name:'Рынок номер 2',contacts:{},thumb:''},res:{ratio:.75,inl:[1]}})""")
    await expect(page.locator('#activateFoundStone')).to_be_visible()
    await expect(page.locator('#jardin')).not_to_be_visible()
    assert not errors, errors
    await page.close()


async def contact_card(browser, origin):
    page = await browser.new_page(viewport={'width':390, 'height':844}, service_workers='block')

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.path.endswith('/jk2_stones'):
            return await route.fulfill(json={'documents':[]})
        if url.hostname == urlsplit(origin).hostname and route.request.method == 'GET' and not url.path.endswith(('.onnx', '.wasm')):
            return await route.continue_()
        return await route.abort()

    await page.route('**/*', intercept)
    show = """async (stone) => {
      await JKL.showFound({state:'found', stone, res:{ratio:.5,inl:[1]}});
      return stone;
    }"""
    card = dict(id='test-card', name='Панин Сергей', thumb='', contacts={'site':'https://jadekey.tech/'})
    heading = page.locator('#sheet.on .sh-name')
    for lang, expected in [('en','Sergei Panin'), ('zh','Sergei Panin'), ('ru','Панин Сергей')]:
        await page.goto(origin+'/scan.html?test&lang='+lang, wait_until='domcontentloaded')
        await page.wait_for_function('!!window.JKL')
        assert await page.evaluate(show, card) == card
        await expect(heading).to_have_text(expected)
        await expect(page.locator('#sheet .row')).to_have_attribute('data-url', card['contacts']['site'])
        for other in [dict(card, contacts={}), dict(card, name='Камень'), dict(card, name='Анна')]:
            await page.evaluate(show, other)
            await expect(heading).to_have_text(other['name'])
    await page.close()


async def main():
    with site() as origin:
        async with async_playwright() as pw:
            async with await pw.webkit.launch() as browser:
                await exercise(browser, origin)
                print('Passed: delayed catalog, guest retry, restaurant and Birkin films, sold and unrelated stones')
                await contact_card(browser, origin)
                print('Passed: contact card in English, Chinese and Russian')


if __name__ == '__main__':
    asyncio.run(main())
