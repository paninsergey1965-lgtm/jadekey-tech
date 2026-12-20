"""Guest camera regression. Run from the web root with Playwright WebKit."""
import asyncio
import runpy
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

site = runpy.run_path('test/owner-views.py')['site']

CAMERA = """() => {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = 720; c.height = 1280;
  // A small off-centre target keeps scanning active without completing a burst.
  const frame = () => {
    g.fillStyle = '#e1dfde'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#164797'; g.fillRect(365, 510, 100, 100);
  };
  frame(); setInterval(frame, 50);
  Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices),'getUserMedia',
    {configurable: true, value: async () => window.feed = c.captureStream(20)});
}"""

ALIGNED = """() => {
  const ov = document.querySelector('#ovS'), w = ov.width, h = ov.height;
  if (!w || !h || Math.abs(w/h - ov.clientWidth/ov.clientHeight) > .005) return false;
  const px = ov.getContext('2d').getImageData(0,0,w,h).data;
  for (const x of [4,w-5]) for (const y of [4,h-5])
    if (px[(y*w+x)*4] < 170 || px[(y*w+x)*4+3] !== 255) return false;
  const k = Math.max(w/720,h/1280), tx = w/2+55*k, ty = h/2-80*k;
  let left=w, right=0, top=h, bottom=0;
  for (let y=0;y<h;y+=2) for (let x=0;x<w;x+=2) {
    const i=4*(y*w+x);
    if (px[i]>190 && px[i+1]>130 && px[i+2]<125) {
      left=Math.min(left,x); right=Math.max(right,x);
      top=Math.min(top,y); bottom=Math.max(bottom,y);
    }
  }
  const i = 4*(Math.round(ty)*w+Math.round(tx));
  return px[i+2] > px[i]+60 && right-left > 80*k && bottom-top > 80*k &&
    Math.hypot((left+right)/2-tx,(top+bottom)/2-ty) < 8*k;
}"""


async def exercise(browser, origin):
    page = await browser.new_page(locale='en-US', viewport={'width':393, 'height':700},
                                  is_mobile=True, device_scale_factor=3, has_touch=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname == '127.0.0.1' or url.scheme in ('blob','data'):
            return await route.continue_()
        if url.path.endswith('/jk2_stones'):
            return await route.fulfill(json={'documents':[{'name':'test/sample','fields':{}}]})
        await route.abort()

    await page.route('**/*', intercept)
    await page.goto(origin+'/scan.html?venue=jardin')
    for lang in ['EN','RU']:
        await expect(page.locator('#btnLang')).to_have_text(lang)
        await expect(page.locator('#chip')).to_have_class('chip ok')
        await page.evaluate(CAMERA)
        # Reproduce a shrunk native preview layer while frame pixels stay full-size.
        await page.add_style_tag(content='#vidS {transform:scale(.56)}')
        for attempt in range(2):
            await page.locator('#shutter').click()
            await page.wait_for_function(ALIGNED, timeout=4500)
            if attempt == 0:
                await page.set_viewport_size({'width':700, 'height':393})
                await page.wait_for_function(ALIGNED, timeout=4500)
                await page.set_viewport_size({'width':393, 'height':700})
                await page.wait_for_function(ALIGNED, timeout=4500)
            await page.locator('#shutter').click()
            await page.wait_for_function("""() => !feed.active && !vidS.srcObject &&
                !shutter.classList.contains('busy')""")
            await page.wait_for_timeout(100)
            assert await page.evaluate("ovS.getContext('2d').getImageData(4,4,1,1).data[3]===0")
        if lang == 'EN':
            await page.locator('#btnLang').click()
            await page.locator('#langMenu button').filter(has_text='Русский').click()
    assert not errors, errors
    await page.close()


async def main():
    with site() as origin:
        async with async_playwright() as pw:
            async with await pw.webkit.launch() as browser:
                await exercise(browser, origin)
                print('Passed: edge coverage, off-centre guide, rotation, stop and restart, EN to RU')


if __name__ == '__main__':
    asyncio.run(main())
