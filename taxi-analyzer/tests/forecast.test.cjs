// node --test taxi-analyzer/tests/forecast.test.cjs （Node 22以上、通信・実データ不要）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
process.env.TZ = 'Asia/Tokyo';
const file = name => fs.readFileSync(path.join(__dirname,'..',name), 'utf8');
const script = file('index.html').split('<script>')[1].split('</script>')[0];
const now = new Date(2026, 11, 22, 8).getTime(), m = 60000, day = 1440*m;
const a = { lat:34.69358, lng:135.19425 }, b = { lat:34.70590, lng:135.19579 };
function app() {
  const noop = () => {};
  const nodes = new Map();
  const querySelector = key => {
    if (!nodes.has(key)) nodes.set(key, { hidden:true, style:{}, dataset:{}, classList:{add:noop,remove:noop,toggle:noop},
      querySelector, querySelectorAll:()=>[], addEventListener:noop, setAttribute:noop, replaceChildren:noop });
    return nodes.get(key);
  };
  const env = vm.createContext({ console, navigator:{onLine:true}, setTimeout:noop, clearTimeout:noop,
    setInterval:noop, queueMicrotask:noop, AbortSignal, localStorage:{getItem:()=>null,setItem:noop,removeItem:noop},
    document:{querySelector,querySelectorAll:()=>[],addEventListener:noop,documentElement:querySelector('html'),body:querySelector('body')},
    addEventListener:noop, location:{protocol:'file:'}, confirm:()=>true, now, a, b, m, day,
    fetch:async()=>{throw Error('予期しない通信')} });
  env.window = env;
  const run = code => vm.runInContext(code, env);
  run('Date.now = () => now');
  run(script.slice(0,script.indexOf('\napplySettings();\nloadEvents();')));
  run(file('kansai.js'));
  run('S=freshState();S.settings.wake=false;S.settings.setupDone=true;S.settings.tab="ana";');
  return { run, env };
}
function history(run) {
  run(`for (let i=1;i<=24;i++){
    const start = now - i*day;
    S.shifts.push({id:i,start,end:start+100*m,status:'off'});
    for (const [j,kind] of ['stand','street','app','radio','resv'].entries()){
      S.rides.push({id:i*10+j,shiftId:i,start:start+(5+20*j)*m,ts:start+(20+20*j)*m,
        kind,app:kind==='app'?{name:'GO'}:null,from:kind==='stand'?{place:{...b,name:'新神戸駅'}}:a,
        to:a,total:kind==='stand'?2200:1500,fare:{meter:1500},pay:'cash'});
    }
  }
  S.shifts.push({id:0,start:now-10000,end:null,status:'vacant',statusSince:now-10000});`);
}
test('種別、地域、予約の除外、深夜の営業日、偶奇制', () => {
  const {run}=app(); history(run);
  const g=run('goNow(placeEngine(),now,a)');
  assert.equal(g.items.length,4);
  assert.equal(g.items[0].name,'新神戸駅');
  assert.ok(g.items.some(x=>x.name==='三宮駅周辺で流し'));
  assert.ok(g.items.some(x=>x.name==='無線'));
  assert.ok(g.items.some(x=>x.name==='GOの配車'));
  assert.equal(run("candOf({kind:'app',app:{name:'Uber'}}).name"),'Uberの配車');
  assert.equal(run("dayType(+new Date(2026,6,20,2))"),'h');
  assert.equal(run("dayType(+new Date(2026,11,30,2))"),'w');
  assert.equal(run("hourDiff(23.5,0.5)"),1);
  assert.equal(run("S.settings.parity={carNo:'1',rules:{'新神戸駅':'same'}};goNow(placeEngine(),now,a).blocked[0]"),'新神戸駅');
});
test('少数の記録、長い空白、修正後の金額、高速代、時刻の重複', () => {
  const {run}=app(); history(run);
  assert.equal(run('goNow(placeEngine().slice(-4),now,a).items.length'),0);
  assert.equal(run('Object.assign(S.rides[0],{toll:200,fare:{tollIn:true}});placeEngine().at(-4).fare'),2000);
  assert.equal(run('S.rides[0].total=3200;placeEngine().at(-4).fare'),3000);
  assert.equal(run('S.shifts[0].start-=180*m;S.rides[1].start-=8*m;placeEngine().length'),94);
});
test('OSRMの座標順、時間・距離の換算、部分欠損、道路時間で順位が入れ替わる',async()=>{
  const {run,env}=app(); history(run);
  let url;
  env.fetch=async u=>{url=u;return {ok:true,json:async()=>({code:'Ok',durations:[[2700,null]],distances:[[12000,null]]})}};
  const routes=await run('roadTable(a,[b,a])');
  assert.match(url,/135\.1943?,34\.6936;135\.1958,34\.7059;.*sources=0&destinations=1;2/);
  assert.equal(routes.size,1);
  assert.equal([...routes.values()][0].km,12);
  env.routes=routes;
  const g=run('goNow(placeEngine(),now,a,routes)');
  assert.notEqual(g.items[0].name,'新神戸駅');
  assert.equal(g.items.at(-1).gap,45);
  assert.equal(run('routedGap([],10,{minutes:5})'),10);
  env.fetch=async()=>({ok:false});
  await assert.rejects(run('roadTable(a,[b])'));
});
test('過去の時点より後の乗車は検証に使わない。分析画面は営業中・入庫後とも描画できる',()=>{
  const {run}=app(); history(run);
  const t='now-3*day';
  const before=run('JSON.stringify(goNow(placeEngine(),'+t+',a))');
  const baseline=run('backtest().rows.at(-1).est');
  run('S.rides[0].total=50000');
  assert.equal(run('JSON.stringify(goNow(placeEngine(),'+t+',a))'),before);
  assert.equal(run('backtest().rows.at(-1).est'),baseline);
  assert.equal(run('completedDays().length'),24);
  assert.ok(run('spotCheck(placeEngine()).n')>0);
  assert.match(run("renderAnalysis();$('#anaBody').innerHTML"),/現在地から道路時間で比較/);
  assert.match(run('fcListHtml()'),/平均絶対誤差/);
  assert.match(run("S.shifts.pop();renderAnalysis();$('#anaBody').innerHTML"),/次の営業/);
});
test('従来方式からの変更には十分な比較日数と改善が必要',()=>{
  const {run}=app();
  run('const f={baseline:100,trend:150}; const past=Array(10).fill({...f,est:100,act:150});');
  assert.equal(run('chooseForecast(f,past.slice(1)).est'),100);
  assert.equal(run('chooseForecast(f,past).est'),150);
  assert.equal(run('chooseForecast(f,past.map(x=>({...x,act:125}))).est'),100);
});
test('GPSは古い座標を再利用せず、精度不良時は再測位、許可拒否時は空欄',async()=>{
  const {run,env}=app(); let n=0;
  const raw=(accuracy,timestamp=now)=>({coords:{latitude:a.lat,longitude:a.lng,accuracy},timestamp});
  env.navigator.geolocation={getCurrentPosition:ok=>ok(++n===1?raw(100):raw(9))};
  assert.equal((await run('getPos()')).acc,9);
  assert.equal(n,2);
  env.navigator.geolocation.getCurrentPosition=ok=>ok(raw(10,now-60000));
  assert.equal(await run('getPos()'),null);
  env.navigator.geolocation.getCurrentPosition=(_,fail)=>fail({code:1});
  assert.equal(await run('getPos()'),null);
});
test('住所取得中に別の座標や手入力が確定したら古い結果を反映しない',async()=>{
  const {run}=app();
  run("let finish; reverseGeocode=()=>new Promise(resolve=>finish=resolve);const o={...a};");
  const p=run('fillAddr(o)');
  run("setLL(o,b);finish('古い住所')");
  assert.equal(await p,false);
  const q=run('fillAddr(o)');
  run("o.manual=true;o.addr='手入力';finish('別の住所')");
  assert.equal(await q,false);
  assert.equal(run('o.addr'),'手入力');
  assert.notEqual(run('addrKey(a)'),run('addrKey({...a,lat:a.lat+.00002})'));
});
test('BOM付きCSVの取り込みで待機と乗車時刻を復元、再取り込みで重複しない',()=>{
  const {run,env}=app();
  env.csv='\uFEFF日時,種別,ステータス,備考,乗車時刻,乗車種別,運賃合計\n2026/12/01 07:00,ステータス,空車,出庫\n2026/12/01 07:05,ステータス,待機,空車から\n2026/12/01 07:40,乗車記録,実車,,2026/12/01 07:15,無線,1500\n2026/12/01 08:30,ステータス,入庫,入庫';
  run('setView=()=>{};toast=()=>{};importLogCsv(csv);importLogCsv(csv)');
  assert.equal(run('S.rides.length'),1);
  assert.equal(run('S.events.filter(e=>e.status==="wait").length'),1);
  assert.equal(run('placeEngine()[0].gap'),15);
});
test('道路比較はボタン操作時に1リクエストに集約し、履歴や金額を送信しない', async()=>{
  const {run,env}=app(); history(run);
  const urls=[];
  env.navigator.geolocation={getCurrentPosition:ok=>ok({coords:{latitude:a.lat,longitude:a.lng,accuracy:8},timestamp:now})};
  env.fetch=async u=>{urls.push(u);return {ok:true,json:async()=>({code:'Ok',durations:[[120,240]],distances:[[600,1100]]})}};
  run('goNowHtml();spotCheck(placeEngine())');
  assert.equal(urls.length,0);
  await run('compareRoads()');
  assert.equal(urls.length,1);
  assert.match(urls[0],/destinations=1;2&/);
  assert.doesNotMatch(urls[0],/新神戸|2200|1500|GO|fare/);
  assert.match(run('goNowHtml()'),/車で約/);
  run('geo.pos.t-=61000');
  assert.doesNotMatch(run('goNowHtml()'),/車で約/);
});
test('乗り場では道路時間に直前の待機時間を足し、過去の移動を二重に足さない',()=>{
  const {run}=app(); history(run);
  run("for (const sh of S.shifts) if(sh.end) S.events.push({shiftId:sh.id,ts:sh.start+m,status:'wait'});");
  const stand=run("goNow(placeEngine(),now,a,new Map([[roadCoord(b),{minutes:7}]])).items.find(c=>c.kind==='stand')");
  assert.equal(stand.wait,4);
  assert.equal(stand.gap,11);
});
test('実車中は道路時間の問い合わせを行わない',async()=>{
  const {run}=app();history(run);
  await run("curShift().status='occupied';compareRoads()");
  assert.equal(run('goNowHtml()'),'');
  assert.equal(run('roadState.sent'),0);
});
