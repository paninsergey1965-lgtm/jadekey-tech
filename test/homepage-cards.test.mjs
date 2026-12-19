import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const homepage = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
// Some samples (e.g. Love) are translated HTML, not screenshots.
const cards = [...homepage.matchAll(/<img\b[^>]*\bdata-ui="([^"]+)"/g)].map(m => m[1]);
const languages = [...new Set([...homepage.matchAll(/<button data-l="([^"]+)"/g)].map(m => m[1]))];

test('the homepage exposes its sample images and language selector', () => {
  assert.ok(cards.includes('tal') && cards.includes('luna'));
  assert.deepEqual(languages.sort(), ['en', 'ru', 'zh']);
});

for (const card of cards) {
  for (const size of ['', '-full']) {
    test(`${card}${size} has distinct screenshots in each language`, () => {
      const seen = new Map();
      for (const lang of languages) {
        const name = `${card}-${lang}${size}.jpg`;
        const bytes = readFileSync(new URL(`../img/ui/${name}`, import.meta.url));
        assert.ok(bytes.length > 0, `Empty screenshot: ${name}`);
        for (const [other, previous] of seen) {
          assert.ok(!bytes.equals(previous), `${name} duplicates ${other}`);
        }
        seen.set(name, bytes);
      }
    });
  }
}
