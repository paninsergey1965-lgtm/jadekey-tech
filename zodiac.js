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
class JadeZodiac extends HTMLElement {
  connectedCallback() {
    const lang = ({ru:0,en:1,zh:2})[this.lang] || 0;
    const t = value=>value.split('|')[lang];
    this.innerHTML = `<section class="z-profile"><h2>${t('Западный зодиак · по дате рождения|Western zodiac · by birth date|西方星座 · 按生日')}</h2><label>${t('Дата рождения|Birth date|生日')} <input type="date"></label><dl aria-live="polite"></dl></section>`;
    const input=this.querySelector('input'), list=this.querySelector('dl');
    input.max=new Date().toLocaleDateString('sv-SE');
    input.value=this.getAttribute('birthday') || '';
    const labels=['Знак зодиака|Zodiac sign|星座','Стихия|Element|元素','Планета-покровитель|Ruling planet|守护星','Камень-символ знака|Symbolic sign stone|星座象征宝石'];
    const render=()=>{
      const row=input.validity.valid && zodiacFor(input.value);
      list.innerHTML=row ? labels.map((label,i)=>`<div><dt>${t(label)}</dt><dd>${t(row[i+1])}</dd></div>`).join('') : '';
    };
    this.querySelector('label').hidden=!!(input.validity.valid && zodiacFor(input.value) && this.hasAttribute('birthday'));
    input.addEventListener('input',render);render();
  }
}
customElements.define('jade-zodiac',JadeZodiac);
