const {el}=portal
let mode='live', page=0, historyEvents
const size=12
const types=['设备','推理','环境','采集']
async function archive(){
  const [predictions, telemetry]=await Promise.all(['predictions','telemetry'].map(async file=>{
    const res=await fetch('/chronos_wur/'+file+'.csv')
    if(!res.ok)throw Error('历史数据不可用')
    const [heading,...lines]=(await res.text()).trim().split(/\r?\n/)
    const fields=heading.split(',')
    return lines.map(line=>{
      const parts=line.split(',')
      return Object.fromEntries(fields.map((f,i)=>[f,parts[i]]))
    })
  }))
  const events=[]
  for(const r of predictions){
    for(const length of [168,24]){
      const value=+r['p50_'+length]
      if(Math.abs(value-r.actual)<=3)continue
      const time=new Date(Date.parse(r.origin.replace(' ','T')+'Z')+3600000*r.lead).toISOString().slice(0,16)
      events.push({zone:r.zone,kind:'推理',sensor:'Tair',reason:'Chronos '+length+'h 偏差',
        detail:'+'+r.lead+' h 预测 '+value.toFixed(2)+' °C，实测 '+Number(r.actual).toFixed(2)+' °C',
        time,id:[r.zone,time,length].join('/'),origin:r.origin,length})
    }
  }
  const gaps=new Map()
  for(const row of telemetry){
    for(const key of Object.keys(row)){
      const id=row.zone+'/'+key
      if(row[key]!==''){gaps.delete(id);continue}
      if(!gaps.has(id)){
        const event={zone:row.zone,kind:'采集',sensor:key,time:row.hour_start.slice(0,16),reason:'记录不足',
          id:id+'/'+row.hour_start,hours:0}
        gaps.set(id,event)
        events.push(event)
      }
      const gap=gaps.get(id)
      gap.detail='连续 '+(++gap.hours)+' 小时有效样本不足'
    }
  }
  return events.sort((a,b)=>b.time.localeCompare(a.time))
}
function render(){
  const inspect=mode==='equipment'
  const live=mode!=='archive'
  el('inspection').hidden=!inspect
  el('indicators').hidden=inspect
  el('eventLine').closest('.duo').hidden=inspect
  el('eventLog').hidden=inspect
  if(live?!portal.snapshot:!historyEvents)return
  const rows=live?portal.snapshot.events:historyEvents
  const {name,acks}=portal.user
  const acknowledged=new Set(acks)
  const status=r=>acknowledged.has(r.id)?'已确认':'未确认'
  const now=portal.snapshot?.zones[0].at(-1).time
  el('sample').textContent=live?portal.house+' 号温室 · 全棚近 48 小时 · 最近采样 '+now.replace('T',' '):'2020 年 WUR 历史记录 · 数据缺口按连续区间计数'
  if(inspect){
    inspection.render(portal.snapshot.devices)
    return
  }
  el('identity').textContent=name?'当前账户 · '+name:'确认告警需登录个人中心'
  el('info').textContent=live?'设备异常可点「巡检」查看原始读数和回执。环境超限依据采样时的分区规则。推理偏差可能与设备动作变化有关。':
    '历史预测按目标小时结束时刻列出 P50 偏差超过 3 °C 的记录。Tair 为比对字段，误差本身无法证明传感器故障。缺测按小时起点列出。'
  const sources=types.filter(t=>live?t!=='采集':t!=='设备' && t!=='环境')
  const counts=Object.fromEntries(sources.map(t=>[t,rows.filter(e=>e.kind===t).length]))
  const pending=rows.filter(e=>!acknowledged.has(e.id)).length
  el('indicators').innerHTML=Object.entries({'未确认':pending,[live?'设备异常':'采集异常']:live?counts.设备:counts.采集,'推理偏差':counts.推理,
    [live?'当前步告警':'历史记录数']:live?rows.filter(r=>r.current).length:rows.length}).map(([k,v])=>'<div>'+k+'<b>'+v+'</b></div>').join('')
  const times=live?portal.snapshot.zones[0].map(r=>r.time.slice(5).replace('T',' ')):
    Array.from({length:35},(_,i)=>new Date(Date.UTC(2020,3,25+i)).toISOString().slice(5,10))
  if(!live && rows.some(r=>r.time.includes('05-30')))times.push('05-30')
  portal.line('eventLine',times,Object.fromEntries(sources.map(t=>[t,times.map(time=>
    rows.filter(r=>r.kind===t && r.time.slice(5).replace('T',' ').startsWith(time)).length)])),'次')
  portal.pie('eventPie',counts,rows.length+' 条')
  const filtered=rows.filter(r=>(!el('area').value||r.zone===el('area').value)&&
    (!el('kind').value||el('kind').value===r.kind)&&(!el('filter').value||el('filter').value===status(r))&&
    [r.zone,r.sensor,r.reason,r.detail].join(' ').toLowerCase().includes(el('search').value.trim().toLowerCase()))
  const pages=Math.max(1,Math.ceil(filtered.length/size))
  page=Math.min(page,pages-1)
  el('resultCount').textContent='共 '+filtered.length+' 条 · '+(page+1)+' / '+pages+' 页'
  el('prev').disabled=!page
  el('next').disabled=page>=pages-1
  el('records').replaceChildren(...filtered.slice(page*size,(page+1)*size).map(e=>{
    const tr=document.createElement('tr')
    for(const v of [e.time.replace('T',' '),e.kind,e.zone+' / '+e.sensor,e.reason,e.detail])tr.insertCell().textContent=v
    if(e.current)tr.className='bad'
    const link=document.createElement('a')
    const query=new URLSearchParams({zone:e.zone,house:portal.house})
    if(live){
      if(e.sensor.endsWith('-WC'))query.set('bed',+e.sensor.slice(1,3)-1)
      query.set('field',e.sensor.split('-')[1])
    }else{
      if(e.origin)query.set('origin',e.origin)
      if(e.length)query.set('length',e.length)
      if(e.kind==='采集'){query.set('gap',e.time);query.set('sensor',e.sensor)}
    }
    link.href=(live?'/dashboard':'/chronos_wur/index.html')+'?'+query
    link.textContent=live?'看板':'回放'
    if(e.kind==='设备'){
      link.textContent='巡检'
      link.href=portal.scoped('/alerts?device='+encodeURIComponent(e.sensor)+'#equipment')
      link.onclick=ev=>{
        if(ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.button)return
        ev.preventDefault()
        el('deviceSearch').value=el('deviceArea').value=el('deviceType').value=''
        el('onlyFaults').checked=false
        inspection.select(e.sensor,false)
        selectMode('equipment')
        scrollTo({top:0})
      }
    }
    tr.insertCell().append(link)
    const button=document.createElement('button')
    button.textContent=acknowledged.has(e.id)?'已确认':name?'确认':'去登录'
    button.disabled=acknowledged.has(e.id)
    button.onclick=async()=>{
      if(!name){location.href=portal.scoped('/profile');return}
      try{await portal.account('ack',{name,event:e.id});render()}catch(err){portal.warn(err.message,'/profile')}
    }
    tr.insertCell().append(button)
    return tr
  }))
}
async function selectMode(value){
  mode=value
  const url=new URL(location.href)
  if(value!=='equipment')url.searchParams.delete('device')
  url.hash=value==='live'?'':value
  history.replaceState(null,'',url)
  for(const option of el('kind').options){
    option.hidden=option.value && (value==='archive'?['环境','设备'].includes(option.value):option.value==='采集')
  }
  page=0
  for(const id of ['archive','live','equipment'])el(id).classList.toggle('primary',id===value)
  el('inject').hidden=mode!=='live'
  el('area').replaceChildren(new Option('全部分区',''))
  for(const area of mode==='live'?['A','B','C']:['AICU','Automatoes','Digilog','IUACAAS','Reference','TheAutomators'])el('area').add(new Option(area))
  el('search').value=el('filter').value=el('kind').value=''
  if(mode==='archive' && !historyEvents)historyEvents=await archive()
  render()
}
for(const id of ['area','search','filter','kind'])el(id).oninput=()=>{page=0;render()}
el('prev').onclick=()=>{page--;render()}
el('next').onclick=()=>{page++;render()}
el('equipment').onclick=()=>selectMode('equipment')
el('live').onclick=()=>selectMode('live')
el('archive').onclick=()=>selectMode('archive').catch(e=>portal.warn(e.message))
el('fault').onchange=()=>{el('probe').hidden=el('fault').value!=='probe'}
el('simulate').onclick=async()=>{
  el('simulate').disabled=true
  el('house').disabled=true
  try{
    const res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({op:'advance',house:portal.house,hour:portal.snapshot.hour,zone:el('faultZone').selectedIndex,
        count:1,shift:0,rain:0,fault:el('fault').value,probe:el('probe').selectedIndex})})
    if(!res.ok)throw Error()
    const data=await res.json()
    if(data.error){portal.update(data.monitor);return}
    if(data.stale){await portal.poll();portal.warn('数据已更新，请重试');return}
    await selectMode('live')
    portal.update(data.monitor)
    el('indicators').scrollIntoView({block:'center'})
  }catch{portal.warn('模拟失败，请检查服务')}
  finally{el('simulate').disabled=false;el('house').disabled=false}
}
function modeFromLocation(){
  return ['#archive','#equipment'].includes(location.hash)?location.hash.slice(1):'live'
}
window.addEventListener('hashchange',()=>{
  const target=modeFromLocation()
  const device=new URLSearchParams(location.search).get('device')
  if(target==='equipment' && device)inspection.select(device)
  selectMode(target).catch(e=>portal.warn(e.message))
})
document.addEventListener('farmupdate',render)
portal.ready.then(()=>selectMode(modeFromLocation()))
