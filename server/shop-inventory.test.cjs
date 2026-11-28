const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const houseId = 'e5ffefc9-87c7-4912-b44b-1464dde5a367';
const flatId = '1cc2f9e6-1bcb-4422-8af3-f8d51d9f8a56';
const canonicalAddress = '121170, Москва, Кутузовский проспект, дом 41, кв 55';

function fixture() {
  const sid = 'abcdefghijklmnopqrst';
  const doc = {name:'stones/'+sid,updateTime:'0',fields:{}};
  const set = (k,v) => doc.fields[k] = {stringValue:v};
  Object.entries({shopState:'available',name:'L10',shopPreview:'data:image/jpeg;base64,AQ=='}).forEach(([k,v]) => set(k,v));
  const payments=new Map();
  const provider = { unavailable: false };
  const house = { country_iso_code: 'RU', postal_code: '121170', city: 'Москва', house: '41',
    house_fias_id: houseId };
  const flat = { unrestricted_value: canonicalAddress, data: { ...house, flat: '55', flat_fias_id: flatId } };
  const building = { unrestricted_value: 'Москва, Кутузовский проспект, дом 41', data: house };
  const context={require,Buffer,AbortSignal,URLSearchParams,
    process:{env:{ DADATA_API_TOKEN:'fixture', CDEK_CLIENT_ID:'fixture', CDEK_CLIENT_SECRET:'fixture' }},
    module:{exports:{}},fetch:async (url,opts) => {
    if (url.startsWith('https://suggestions.dadata.ru/')) {
      if (provider.unavailable) return { ok: false };
      const {query} = JSON.parse(opts.body);
      const suggestions = url.endsWith('/suggest/address') ? [
        { unrestricted_value: 'Москва, Кутузовский проспект', data: { ...house, house: null } },
        { ...flat, data: { ...flat.data, flat_fias_id: null } },
        flat, building,
      ] : query === flatId ? [flat] : query === houseId ? [building] : [];
      return { ok:true, json:async()=>({ suggestions }) };
    }
    if (url === 'https://api.cdek.ru/v2/oauth/token') {
      return { ok:true, json:async()=>({ access_token:'fixture-token', expires_in:3600 }) };
    }
    if (url.startsWith('https://api.cdek.ru/v2/deliverypoints?')) {
      const params = new URL(url).searchParams;
      const active = { code:'MSK042', is_handout:true,
        location:{ country_code:'RU', city:'Москва', address:'проспект Кутузовский, 41', postal_code:'121170' } };
      return { ok:true, json:async()=> [
        ...((params.get('code') === 'MSK042' || params.get('postal_code') === '121170') ? [active] : []),
        { ...active, code:'MSK043', is_handout:false }
      ] };
    }
    if (opts?.method === 'POST') {
      const request=JSON.parse(opts.body), key=opts.headers['Idempotence-Key'];
      if (!payments.has(key)) payments.set(key,{id:'pay'+payments.size,status:'pending',amount:request.amount,
        metadata:request.metadata,confirmation:{confirmation_url:'https://example.test/pay'}});
      return {ok:true,json:async()=>payments.get(key)};
    }
    return {ok:true,json:async()=>[...payments.values()].find(x=>url.endsWith(x.id))};
  },mockFs:async(method,path,body)=>{
    if (method === 'GET') return structuredClone(doc);
    const [write]=body.writes;
    if (write.currentDocument.updateTime !== doc.updateTime) throw Error('concurrent modification');
    Object.assign(doc.fields,write.update.fields);
    doc.updateTime=String(Number(doc.updateTime)+1);
  }};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('./shop-function.js'),'utf8')+'\nfs=mockFs;',context);
  const order={id:'catalog-stone',sid,mode:'love',attempt:crypto.randomUUID(),name:'Тест',phone:'000',
    email:'test@example.org',delivery:'post',deliveryTarget:'address',deliveryRef:flatId,termsAccepted:'1'};
  return {context,order,doc,payments,provider};
}

for(const [mode,price] of Object.entries({love:2900,luna:3500,tal:4200,path:5500})){
  test(mode+' uses the approved price, reserves the whole stone and applies the paid mode once', async()=>{
    const {context,order,doc,payments}=fixture();order.mode=mode;
    const [first,other]=await Promise.all([context.pay(order),context.pay({...order,attempt:crypto.randomUUID(),mode:'path'})]);
    assert.equal(first[0],200);assert.equal(other[0],409);
    assert.equal((await context.pay(order))[0],200);
    assert.equal(payments.size,1);const [payment]=payments.values();
    assert.equal(payment.amount.value,price+'.00');assert.equal(doc.fields.shopState.stringValue,'reserved');
    payment.status='succeeded';
    await context.webhook({event:'payment.succeeded',object:{id:payment.id}});
    const version=doc.updateTime;
    await context.webhook({event:'payment.succeeded',object:{id:payment.id}});
    assert.equal(doc.updateTime,version);
    assert.equal(doc.fields.shopState.stringValue,'sold');
    assert.equal(doc.fields.buy.stringValue,mode);assert.equal((await context.pay(order))[0],409);
  });
}
test('only the verified current cancellation releases the physical stone',async()=>{
  const {context,order,doc,payments}=fixture();await context.pay(order);
  const [payment]=payments.values();
  await context.webhook({event:'payment.canceled',object:{id:payment.id}});
  assert.equal(doc.fields.shopState.stringValue,'reserved');
  payment.status='canceled'; await context.webhook({event:'payment.canceled',object:{id:payment.id}});
  assert.equal(doc.fields.shopState.stringValue,'available');
  assert.equal((await context.pay({...order,attempt:crypto.randomUUID()}))[0],200);
  await context.webhook({event:'payment.canceled',object:{id:payment.id}});
  assert.equal(doc.fields.shopState.stringValue,'reserved');
});

test('custom quote is checked, reserved and settled at its original price', async()=>{
  const {context,order,doc,payments}=fixture();
  doc.fields.shopPrices={stringValue:'{"love":100}'};
  assert.equal((await context.pay({...order,displayedPrice:2900}))[0],409);
  assert.equal(payments.size,0);
  assert.equal((await context.pay({...order,displayedPrice:100}))[0],200);
  const [payment]=payments.values();
  assert.equal(payment.amount.value,'100.00');
  doc.fields.shopPrices={stringValue:'{"love":200}'};
  payment.status='succeeded';
  await context.webhook({event:'payment.succeeded',object:{id:payment.id}});
  assert.equal(doc.fields.shopState.stringValue,'sold');
});


test('checkout only shows complete addresses and resolves a canonical address before payment', async () => {
  const {context,order,payments} = fixture();
  const [status, body] = await context.suggestDelivery({deliveryTarget:'address', query:'Москва Кутузовский 41'});
  assert.equal(status,200);
  assert.deepEqual(Array.from(body.options, option => option.ref), [flatId,houseId]);
  assert.equal((await context.pay({...order,address:'Подставной адрес'}))[0],200);
  assert.equal([...payments.values()][0].metadata.address,canonicalAddress);
});

test('an invalid or incomplete address cannot reserve the stone or create a payment', async () => {
  const {context,order,doc,payments,provider} = fixture();
  assert.equal((await context.pay({...order,deliveryRef:'',address:'Москва'}))[0],400);
  assert.equal((await context.pay({...order,deliveryRef:'28f6c53a-72db-4d76-b35d-31ed85db38ce'}))[0],400);
  assert.equal((await context.pay({...order,deliveryRef:houseId}))[0],400);
  provider.unavailable = true;
  assert.equal((await context.pay(order))[0],503);
  assert.equal(doc.fields.shopState.stringValue,'available');
  assert.equal(payments.size,0);
});

test('a house without apartment can be confirmed explicitly', async () => {
  const {context,order,payments} = fixture();
  assert.equal((await context.pay({...order,deliveryRef:houseId,noApartment:true}))[0],200);
  assert.equal([...payments.values()][0].metadata.address,'121170, Москва, Кутузовский проспект, дом 41');
});

test('CDEK uses the actual active pickup code and address, without a map', async () => {
  const {context,order,doc,payments} = fixture();
  const [status, body] = await context.suggestDelivery({deliveryTarget:'point',query:'121170'});
  assert.equal(status,200);
  assert.deepEqual(Array.from(body.options, option => option.ref), ['MSK042']);
  const pickup = { ...order, delivery:'cdek', deliveryTarget:'point' };
  assert.equal((await context.pay({...pickup,deliveryRef:'MSK043'}))[0],400);
  assert.equal(doc.fields.shopState.stringValue,'available');
  assert.equal((await context.pay({...pickup,deliveryRef:'MSK042'}))[0],200);
  assert.equal([...payments.values()][0].metadata.address,'121170, Москва, проспект Кутузовский, 41, ПВЗ MSK042');
});
