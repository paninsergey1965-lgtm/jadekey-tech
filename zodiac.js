const signs = [
  // Start (MMDD), sign, element, traditional ruler, symbolic stone (Russian / English / Chinese).
  [120,'Водолей|Aquarius|水瓶座','Воздух|Air|风','Сатурн|Saturn|土星','Аметист|Amethyst|紫水晶'],
  [219,'Рыбы|Pisces|双鱼座','Вода|Water|水','Юпитер|Jupiter|木星','Аквамарин|Aquamarine|海蓝宝石'],
  [321,'Овен|Aries|白羊座','Огонь|Fire|火','Марс|Mars|火星','Алмаз|Diamond|钻石'],
  [420,'Телец|Taurus|金牛座','Земля|Earth|土','Венера|Venus|金星','Изумруд|Emerald|祖母绿'],
  [521,'Близнецы|Gemini|双子座','Воздух|Air|风','Меркурий|Mercury|水星','Агат|Agate|玛瑙'],
  [621,'Рак|Cancer|巨蟹座','Вода|Water|水','Луна|Moon|月亮','Лунный камень|Moonstone|月光石'],
  [723,'Лев|Leo|狮子座','Огонь|Fire|火','Солнце|Sun|太阳','Перидот|Peridot|橄榄石'],
  [823,'Дева|Virgo|处女座','Земля|Earth|土','Меркурий|Mercury|水星','Сапфир|Sapphire|蓝宝石'],
  [923,'Весы|Libra|天秤座','Воздух|Air|风','Венера|Venus|金星','Опал|Opal|蛋白石'],
  [1023,'Скорпион|Scorpio|天蝎座','Вода|Water|水','Марс|Mars|火星','Топаз|Topaz|托帕石'],
  [1122,'Стрелец|Sagittarius|射手座','Огонь|Fire|火','Юпитер|Jupiter|木星','Бирюза|Turquoise|绿松石'],
  [1222,'Козерог|Capricorn|摩羯座','Земля|Earth|土','Сатурн|Saturn|土星','Гранат|Garnet|石榴石']
];
function zodiacFor(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(value+'T12:00:00Z');
  if (isNaN(day) || day.toISOString().slice(0,10)!==value) return null;
  const md = (day.getUTCMonth()+1)*100 + day.getUTCDate();
  return signs.filter(row=>row[0]<=md).pop() || signs[11];
}
// One traditional birthstone per month from GIA's birthstone list.
const birthstones = [
  'Гранат|Garnet|石榴石','Аметист|Amethyst|紫水晶','Аквамарин|Aquamarine|海蓝宝石',
  'Алмаз|Diamond|钻石','Изумруд|Emerald|祖母绿','Жемчуг|Pearl|珍珠',
  'Рубин|Ruby|红宝石','Перидот|Peridot|橄榄石','Сапфир|Sapphire|蓝宝石',
  'Опал|Opal|蛋白石','Топаз|Topaz|托帕石','Бирюза|Turquoise|绿松石'
];
function stoneCard(value, lang) {
  const sign = zodiacFor(value);
  if (!sign) return '';
  const locale = ['ru-RU','en-US','zh-CN'][lang];
  const text = field => field.split('|')[lang];
  const date = new Date(value+'T12:00:00Z');
  const label = date.toLocaleDateString(locale,{day:'numeric',month:'long',timeZone:'UTC'});
  const stone = text(sign[4]), monthly = text(birthstones[date.getUTCMonth()]);
  const stones = stone === monthly
    ? `<strong>${stone}</strong>${text(' — камень и твоего знака, и месяца рождения.| is the stone of both your sign and your birth month.|既是你的星座宝石，也是你的生辰石。')}`
    : `<strong>${stone}</strong>${text(' — камень твоего знака.| is the stone of your sign.|是你的星座宝石。')} <strong>${monthly}</strong>${text(' — камень месяца твоего рождения.| is your birthstone.|是你的生辰石。')}`;
  return `<h3>${label} · ${text(sign[1])}</h3><p>${stones}</p><small>${text('Стихия|Element|元素')} — ${text(sign[2])} · ${text('Планета-покровитель|Ruling planet|守护星')} — ${text(sign[3])}</small>`;
}
class JadeZodiac extends HTMLElement {
  connectedCallback() {
    const lang = ({ru:0,en:1,zh:2})[this.lang] || 0;
    const t = value=>value.split('|')[lang];
    this.innerHTML = `<section class="z-profile"><h2>${t('Твои камни по дате рождения|Your stones by birth date|你的生日宝石')}</h2><label>${t('Дата рождения|Birth date|生日')} <input type="date"></label><div class="z-stones" aria-live="polite"></div></section>`;
    const input=this.querySelector('input'), list=this.querySelector('.z-stones');
    input.max=new Date().toLocaleDateString('sv-SE');
    input.value=this.getAttribute('birthday') || this.getAttribute('example') || '';
    const render=()=>{
      list.innerHTML=input.validity.valid ? stoneCard(input.value,lang) : '';
    };
    this.querySelector('label').hidden=!!(input.validity.valid && zodiacFor(input.value) && this.hasAttribute('birthday'));
    input.addEventListener('input',render);render();
  }
}
customElements.define('jade-zodiac',JadeZodiac);
