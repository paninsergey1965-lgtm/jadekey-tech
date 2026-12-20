"""Run from site root. Use a synthetic image, local model, and mock the entire backend."""
import asyncio
import base64
import runpy
from urllib.parse import urlsplit, parse_qs

from playwright.async_api import async_playwright, expect

helpers = runpy.run_path('test/owner-views.py')
site, document = helpers['site'], helpers['document']
FISH = 'SKsx7WT8wfBnEO6C8mRU'
THUMB = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
STAMP = '2026-01-01T00:00:00.000000Z'


async def exercise(browser, origin):
    page = await browser.new_page(locale='ru-RU', viewport={'width':390, 'height':844},
                                  service_workers='block')
    writes, errors = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    async def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname == '127.0.0.1' or url.scheme in ('blob', 'data'):
            return await route.continue_()
        if url.hostname == 'securetoken.googleapis.com':
            return await route.fulfill(json={'id_token':'fixture', 'user_id':'Tr0dEgYZr0RljJP81rY8ELsTTUq2', 'expires_in':'3600'})
        if url.hostname == 'firestore.googleapis.com':
            if req.method == 'GET' and url.path.endswith('/jk2_stones'):
                compact = 'mask.fieldPaths' in parse_qs(url.query)
                fields = {} if compact else {'thumb':THUMB}
                front = document('jk2_stones/'+FISH, name='Рынок камень', **fields)
                front['updateTime'] = STAMP
                docs = [front, document('jk2_stones/other', name='Рынок камень', **fields),
                        document('jk2_stones/shop', name='L23', **fields)]
                if writes:
                    docs.append(writes[1]['update'])
                return await route.fulfill(json={'documents':docs})
            if req.method == 'GET' and url.path.endswith('/jk2_stones/'+FISH):
                return await route.fulfill(json=document('jk2_stones/'+FISH, thumb=THUMB))
            if req.method == 'GET' and url.path.endswith('/jk2_patches/'+FISH+'_B'):
                return await route.fulfill(json=writes[2]['update'])
            if req.method == 'POST' and url.path.endswith('/documents:commit'):
                assert req.headers.get('authorization') == 'Bearer fixture'
                writes.extend(req.post_data_json['writes'])
                return await route.fulfill(json={})
            if req.method == 'GET' and url.path.endswith('/stones'):
                return await route.fulfill(json={'documents':[]})
        errors.append((req.method, url.hostname, url.path))
        await route.abort()

    await page.route('**/*', intercept)
    await page.goto(origin+'/scan.html?venue=fish&reverse=fish')
    await expect(page.locator('#toast')).to_contain_text('Войди как администратор')
    await expect(page.locator('#vAdd')).not_to_be_visible()
    await page.evaluate("localStorage.setItem('jk2_rt','fixture')")
    await page.goto(origin+'/scan.html?reverse=fish&test&cpu=1')
    await expect(page.locator('#vAdd')).to_be_visible(timeout=60000)
    await expect(page.locator('#addTitle')).to_have_text('Рынок камень · обратная сторона')
    await expect(page.locator('#formPart')).not_to_be_visible()
    # Exercise the regular collection entry and confirm that no shop actions were added.
    async def select(key):
        await page.locator('#grid button[data-id="'+key+'"]').click()
    await page.locator('#nColl').click()
    await select('other')
    await expect(page.locator('#addReverse')).to_have_count(0)
    await page.locator('#sheet').dispatch_event('click')
    await select('shop')
    await expect(page.locator('#addReverse')).to_be_visible()
    await page.locator('#sheet').dispatch_event('click')
    await select(FISH)
    await expect(page.locator('#shopFile,#shopPricesBtn,#shopPublish')).to_have_count(0)
    await page.locator('#addReverse').click()
    await expect(page.locator('#vAdd')).to_be_visible()
    assert not writes
    image = await page.evaluate("""() => {
        const c=document.createElement('canvas'); c.width=c.height=600;
        const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,600,600);
        g.beginPath();g.ellipse(300,300,180,219,.3,0,2*Math.PI);g.clip();
        g.fillStyle='#783631';g.fillRect(0,0,600,600);
        for(let n=0;n<148;n++) {
          g.fillStyle=['#c98f72','#421919','#8a463e','#f4ce87'][n%4];
          g.fillRect(105+(n*89)%394,90+(n*37)%431,5+n%24,6+n%19);
        }
        return c.toDataURL().split(',')[1];
    }""")
    file = dict(name='pattern.png', mimeType='image/png', buffer=base64.b64decode(image))
    for retry in (True,False):
        await page.locator('#fileAdd').set_input_files(file)
        await expect(page.locator('#saveReverse')).to_be_visible(timeout=20000)
        await expect(page.locator('#sheet img')).to_have_count(2)
        assert not writes
        if retry:
            await page.locator('#retryReverse').click()
    await page.locator('#saveReverse').evaluate("b => { b.click(); b.click(); }")
    await expect(page.locator('#toast')).to_have_text('Обратная сторона сохранена')
    assert len(writes)==3
    parent, side, patches = writes
    assert parent['currentDocument']=={'updateTime':STAMP}
    assert parent['updateMask']=={'fieldPaths':['name']}
    assert parent['update']['name'].endswith('/jk2_stones/'+FISH)
    assert parent['update']['fields']=={'name':{'stringValue':'Рынок камень'}}
    for w, col in [(side,'jk2_stones'),(patches,'jk2_patches')]:
        assert w['update']['name'].endswith('/'+col+'/'+FISH+'_B')
        assert w['currentDocument']=={'exists':False}
    assert side['update']['fields']['of']['stringValue']==FISH
    assert side['update']['fields']['n']['doubleValue']>0
    assert not {'contacts','love','mode','owner','shopState'} & side['update']['fields'].keys()
    await page.evaluate("""id => JKL.showFound({state:'found',stone:{id:id+'_B',of:id}})""",FISH)
    await expect(page.locator('#jardin video')).to_have_attribute('src','./video/fish-morjim.mp4?v=crab2')
    await page.locator('#jardinClose').click()
    await page.locator('#nColl').click()
    await select(FISH)
    await expect(page.locator('#addReverse')).to_have_count(0)
    # A second visit cannot reopen the registration form. Try the actual guest
    # recognition pipeline on the image captured above with a simulated camera.
    await page.goto(origin+'/scan.html?venue=fish&reverse=fish')
    await expect(page.locator('#toast')).to_have_text('Обратная сторона уже сохранена')
    await expect(page.locator('#vAdd')).not_to_be_visible()
    await page.evaluate("localStorage.clear()")
    await page.goto(origin+'/scan.html?venue=fish&cpu=1')
    await expect(page.locator('#chip')).to_have_class('chip ok')
    await page.evaluate("""async data => {
        const img = new Image(); img.src='data:image/png;base64,'+data; await img.decode();
        const c = document.createElement('canvas'); c.width=720; c.height=960;
        const g = c.getContext('2d'); g.fillStyle='white'; g.fillRect(0,0,720,960);
        const paint = () => g.drawImage(img,60,180,600,600);
        paint(); setInterval(paint,80);
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices),'getUserMedia',
            {configurable:true,value:async()=>c.captureStream(12)});
    }""",image)
    await page.locator('#shutter').click()
    await expect(page.locator('#jardin video')).to_have_attribute('src','./video/fish-morjim.mp4?v=crab2',timeout=50000)
    assert len(writes)==3
    assert not errors, errors
    await page.close()


async def main():
    with site() as origin:
        async with async_playwright() as p:
            async with await p.chromium.launch(executable_path='/usr/bin/chromium') as browser:
                await exercise(browser, origin)
                print('Passed: guest denied, admin shortcut, capture, retry, guarded save and film routing')


if __name__ == '__main__':
    asyncio.run(main())
