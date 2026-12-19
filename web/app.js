const $ = id => document.getElementById(id)
const names = ['空气温度','相对湿度','光照强度','CO₂ 浓度','土壤墒情']
const units = ['°C','%','klx','ppm','%']
const colors = ['#078356','#3084be','#d59622','#8570c7','#97912b']
const zones = ['A 区','B 区','C 区']
const devices = ['通风风机','水肥一体泵','LED 补光灯','遮阳卷帘']
const fmt = (value, i) => value == null ? '缺失' : value.toFixed(i===3 ? 0 : 1)
let data, zone=0, metric=0, hours=12, tab='home', busy=false, timer
let pending=false
async function request(op='view', extra={}) {
  if(busy){
    if(op==='view') pending=true
    return
  }
  busy=true
  $('step').disabled=true
  $('house').disabled=true
  try{
    const payload={op,house:portal.house,zone,hour:data?.hour,shift:tab==='lab'?$('shift').value:0,
      rain:tab==='lab'?$('rain').value:0,...extra}
    const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
    if(!response.ok) throw Error('操作失败，请检查参数')
    const result=await response.json()
    if(result.stale){ pending=true; return }
    portal.update(result.monitor)
    if(result.error){
      $('trend').hidden=true
      throw Error(result.error)
    }
    $('trend').hidden=tab==='report'
    data=result
    if(!pending) render()
  }catch(error){
    $('notice').textContent='无法更新仿真 · '+error.message
    console.error(error)
  }finally{
    busy=false
    $('step').disabled=false
    $('house').disabled=false
    if(pending){pending=false; request()}
  }
}
function buttons(id,labels,active,change){
  $(id).replaceChildren(...labels.map((name,i)=>{
    const button=document.createElement('button')
    button.textContent=name
    button.className=i===active?'active':''
    button.onclick=()=>change(i)
    return button
  }))
}
function selectZone(i){
  if(busy)return
  zone=i
  request()
}
function render(){
  const last=data.history.at(-1)
  $('clock').textContent='仿真时间　'+last.time.replace('T',' ')+'　·　按步推进'
  $('zone').textContent=zones[zone]
  $('notice').textContent=data.alerts.length?'当前告警　'+data.alerts.join(' · '):''
  const equipment=data.monitor.devices.filter(d=>d.zone==='ABC'[zone])
  const issues=equipment.filter(d=>d.status)
  $('hardwareLink').hidden=!issues.length
  if(issues.length){
    $('hardwareLink').href=portal.scoped('/alerts?device='+issues[0].sensor+'#equipment')
    $('hardwareLink').textContent='设备异常 · '+issues.map(d=>d.sensor+' '+d.status).join('、')+'　查看巡检 →'
  }
  $('outside').textContent='室外 '+fmt(last.outside[0])+' °C　'+fmt(last.outside[1])+'% RH'
  buttons('zones',zones,zone,selectZone)
  $('metrics').innerHTML=names.map((name,i)=>'<button class="'+(i===metric?'active':'')+'">'+name+(equipment[i].status?' · 估计值':'')+
    '<br><b>'+fmt(last.clean[i],i)+'</b> '+units[i]+'<canvas width="180" height="70"></canvas></button>').join('')
  Array.from($('metrics').children).forEach((button,i)=>{
    button.onclick=()=>{
      metric=i
      if(tab==='report') location.hash='home'
      else render()
    }
    const ctx=button.querySelector('canvas').getContext('2d')
    const values=data.history.slice(-24).map(r=>r.clean[i])
    const low=Math.min(...values), spread=Math.max(...values)-low||1
    ctx.strokeStyle=colors[i]
    ctx.lineWidth=4
    ctx.lineJoin='round'
    values.forEach((v,j)=>ctx.lineTo(j*180/23,64-(v-low)*54/spread))
    ctx.stroke()
    ctx.lineTo(180,70)
    ctx.lineTo(0,70)
    ctx.fillStyle=colors[i]+'14'
    ctx.fill()
  })
  drawGarden(zone,data.action,selectedBed)
  plotFarm()
  buttons('pins',data.beds.map((bed,i)=>'ABC'[i]+' · '+fmt(bed[metric],metric)+units[metric]),zone,selectZone)
  Array.from($('pins').children).forEach((pin,i)=>{
    pin.classList.add('pin')
    pin.style.left=(29+20.7*i)+'%'
    pin.style.top=(31+11*i)+'%'
  })
  buttons('mode',['自动','手动'],data.auto?0:1,i=>{if(i!==Number(!data.auto))request('mode')})
  $('devices').innerHTML=devices.map((name,i)=>'<div class="device"><em>'+['✣','♧','☀','▤'][i]+
    '</em><div>'+name+'</div><span>'+(equipment[9+i].status || (data.action[i]?'已开启':'已关闭'))+'</span><button role="switch" aria-label="'+name+
    '" aria-checked="'+!!data.action[i]+'" class="'+(data.action[i]?'on':'')+'" '+(data.auto?'disabled':'')+'></button></div>').join('')
  $('devices').querySelectorAll('button').forEach((button,index)=>button.onclick=()=>request('switch',{index}))
  $('policy').textContent=data.auto?'LSTM 预测控制 · 自动优化通风与灌溉，最短启停间隔 2 小时。':'手动模式 · 开关指令在下一仿真小时生效。'
  const events=data.history.flatMap(r=>r.events.map(([field,reason])=>{
    const i=['temp','rh','lux','co2','soil'].indexOf(field)
    return [r.time.replace('T',' '),names[i],reason,fmt(r.raw[i],i),fmt(r.clean[i],i)]
  })).reverse()
  $('events').innerHTML=events.length?table(['时间','测点','诊断','原值','估计值'],events):'近 48 小时未发现异常'
  reports()
  drawChart()
}
function drawChart(){
  if(!data||tab==='report')return
  buttons('horizons',['6 h','12 h','24 h'],[6,12,24].indexOf(hours),i=>{hours=[6,12,24][i];drawChart()})
  $('chartName').textContent=names[metric]+'趋势 · '+units[metric]
  const selection=$('model').value
  const keys=selection==='both'?['lstm','transformer']:[selection]
  const history=data.history.slice(-13).map(r=>r.clean[metric])
  const lines=[{name:'历史估计',values:history,color:'#087b56',start:0}]
  for(const key of keys){
    lines.push({name:key==='lstm'?'LSTM':'Transformer',color:key==='lstm'?'#3575d1':'#df8d29',
      start:12,values:[history.at(-1),...data.forecasts[key].slice(0,hours).map(v=>v[metric])]})
  }
  if(tab==='lab'){
    lines.push({name:'原天气 LSTM',color:'#87999a',start:12,values:[history.at(-1),...data.base.slice(0,hours).map(v=>v[metric])]})
    const f=data.forecasts[keys[0]].slice(0,hours)
    const risks=new Set()
    f.forEach(v=>{
      if(v[0]>data.rules.temp)risks.add('高温')
      if(v[1]>data.rules.rh)risks.add('高湿')
      if(v[4]<data.rules.soil)risks.add('缺水')
    })
    $('impact').textContent=lines[1].name+' · '+hours+' 小时后预计 '+fmt(f.at(-1)[0])+' °C，湿度 '+fmt(f.at(-1)[1])+
      '%　｜　窗口内'+(risks.size?'预警　'+[...risks].join('、'):'无超限')+'　｜　推演仅影响预测，实际仿真仍使用原天气。'
  }
  $('legend').innerHTML=lines.map(l=>'<span style="color:'+l.color+'">━　'+l.name+'</span>').join('')
  $('accuracy').innerHTML='<span>假设当前设备状态持续 · 模拟测试集 MAE</span><span>'+
    [...keys,'baseline'].map(k=>({lstm:'LSTM',transformer:'Transformer',baseline:'持久性基线'})[k]+' '+data.metrics[k][hours][metric]+units[metric]).join('　')+'</span>'
  const canvas=$('chart'), width=canvas.clientWidth, height=canvas.clientHeight
  canvas.width=width*2
  canvas.height=height*2
  const ctx=canvas.getContext('2d')
  ctx.scale(2,2)
  const values=lines.flatMap(l=>l.values)
  const low=Math.floor(Math.min(...values)-1), high=Math.ceil(Math.max(...values)+1)
  const x=i=>48+(width-72)*i/(hours+12)
  const y=v=>height-32-(height-50)*(v-low)/(high-low)
  const time=i=>String((data.hour+i-12)%24).padStart(2,'0')+':00'
  ctx.fillStyle='#f3f7fc'
  ctx.fillRect(x(12),18,x(hours+12)-x(12),height-50)
  ctx.font='12px Segoe UI, Microsoft YaHei'
  ctx.fillStyle='#69837b'
  ctx.textAlign='right'
  for(let i=0;i<=4;i++){
    const v=low+(high-low)*i/4
    ctx.fillText(v.toFixed(high-low<10?1:0),41,y(v)+4)
    ctx.fillStyle='#dee7e4'
    ctx.fillRect(48,y(v),width-72,1)
    ctx.fillStyle='#69837b'
  }
  ctx.textAlign='center'
  for(let i=0;i<=hours+12;i+=width<550?6:3)ctx.fillText(i===12?'现在':time(i),x(i),height-9)
  lines.forEach(l=>{
    ctx.beginPath()
    ctx.setLineDash(l.start?[7,4]:[])
    ctx.strokeStyle=l.color
    ctx.lineWidth=2.5
    ctx.lineJoin='round'
    l.values.forEach((v,i)=>ctx.lineTo(x(i+l.start),y(v)))
    ctx.stroke()
  })
  $('tip').hidden=true
  canvas.onpointermove=e=>{
    const i=Math.max(0,Math.min(hours+12,Math.round((e.offsetX-48)*(hours+12)/(width-72))))
    $('tip').textContent=time(i)+'　'+(i-12)+' h\n'+lines.filter(l=>l.values[i-l.start]!=null)
      .map(l=>l.name+' '+fmt(l.values[i-l.start],metric)+units[metric]).join('\n')
    $('tip').hidden=false
    $('tip').style.left=Math.max(0,Math.min(width-$('tip').offsetWidth,x(i)+5))+'px'
  }
  canvas.onpointerleave=()=>$('tip').hidden=true
}
function table(headers,rows){
  return '<table><tr>'+headers.map(v=>'<th>'+v+'</th>').join('')+'</tr>'+
    rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</table>'
}
function reports(){
  const sum=(rows,i)=>rows.reduce((s,r)=>s+r[i],0)
  const totals=[...data.totals,[sum(data.totals,0),sum(data.totals,1)]]
  $('usage').innerHTML=table(['区域','累计用水 (L)','累计用电 (kWh)'],totals.map(([w,e],i)=>[zones[i]||'合计',w,e.toFixed(2)]))+
    '<p>含起始 48 小时预热，共 '+(data.hour+1)+' 小时。</p>'
  const summary=[0,1].map(mode=>[2,3,4,5].map(i=>+sum(data.results.filter(r=>r[0]===mode),i).toFixed(2)))
  const savings=summary[0].map((v,i)=>((v-summary[1][i])*100/v).toFixed(1)+'%')
  const headers=['策略','用水 (L)','用电 (kWh)','启停 (次)','超限 (区·时)']
  const rows=[['阈值控制',...summary[0]],['预测控制',...summary[1]],['降幅',...savings]]
  $('compare').innerHTML=table(headers,rows)
  $('export').onclick=()=>{
    const a=document.createElement('a')
    a.download='AgriTwin-7d.csv'
    a.href=URL.createObjectURL(new Blob(['\ufeff'+[headers,...rows].map(r=>r.join(',')).join('\r\n')],{type:'text/csv'}))
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
}
function switchTab(name){
  tab=name
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab))
  for(const id of ['home','report','lab'])$(id).hidden=id!==tab
  $('trend').hidden=tab==='report'
  $('quality').hidden=tab!=='home'
  request()
}
window.addEventListener('hashchange',()=>switchTab(activeTab()))
function activeTab(){
  return ['#report','#lab'].includes(location.hash)?location.hash.slice(1):'home'
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{location.hash=b.dataset.tab})
$('model').onchange=drawChart
window.addEventListener('resize',drawChart)
$('step').onclick=()=>request('advance',{count:+$('count').value})
for(const fault of ['loss','bias'])$(fault).onclick=()=>request('advance',{count:1,fault})
$('rulesBtn').onclick=()=>{
  if(!data)return
  for(const [k,v] of Object.entries(data.rules))$('form').elements[k].value=v
  $('modal').showModal()
}
$('cancel').onclick=()=>$('modal').close()
$('form').onsubmit=e=>{
  e.preventDefault()
  $('modal').close()
  request('rules',{rules:Object.fromEntries(new FormData(e.target))})
}
function adjust(){
  $('degree').textContent=$('shift').value+' °C'
  $('percent').textContent=$('rain').value+'%'
  clearTimeout(timer)
  timer=setTimeout(()=>request(),90)
}
$('shift').oninput=$('rain').oninput=adjust
$('reset').onclick=()=>{$('shift').value=$('rain').value=0;adjust()}
$('degree').textContent='0 °C'
$('percent').textContent='0%'
zone=Math.max(0,['A','B','C'].indexOf(query.get('zone')))
metric=Math.max(0,['TEMP','RH','LUX','CO2','SOIL','WC'].indexOf(query.get('field')))
if(metric===5)metric=4
$('scene').onclick=e=>{
  const dx=e.offsetX*800/e.target.clientWidth-66
  const dy=e.offsetY*320/e.target.clientHeight-163
  const pos=(40*dx+87*dy)/9685
  const depth=(35*dx-166*dy)/9685
  if(pos>=0 && pos<3 && depth>=0 && depth<=2){
    const area=Math.floor(pos)
    setBed(area,Math.min(3,Math.floor((pos-area)*4)))
  }
}
switchTab(activeTab())

// ===== 智能环控助手（可配置模型 API）=====
const controls=['风机','水肥泵','补光','卷帘']
const API_PRESETS={
  deepseek:{base:'https://api.deepseek.com',models:['deepseek-chat','deepseek-reasoner']},
  openai:{base:'https://api.openai.com/v1',models:['gpt-4o-mini','gpt-4o','gpt-4.1-mini']},
  moonshot:{base:'https://api.moonshot.cn/v1',models:['moonshot-v1-8k','moonshot-v1-32k']},
  qwen:{base:'https://dashscope.aliyuncs.com/compatible-mode/v1',models:['qwen-plus','qwen-turbo','qwen-max']},
  zhipu:{base:'https://open.bigmodel.cn/api/paas/v4',models:['glm-4-flash','glm-4-plus','glm-4-air']},
  ollama:{base:'http://127.0.0.1:11434/v1',models:['qwen2.5:7b','llama3.1:8b']}
}
let apiCfg=null
const CHAT_KEY=portal.house==='01'?'agritwin.chat':'agritwin.chat.'+portal.house
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
const nowISO=()=>new Date().toISOString()
const tsLabel=ts=>{
  if(!ts)return ''
  const d=new Date(ts)
  if(isNaN(d))return ''
  return d.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
}

// 会话：{id, title, updated, messages:[{role,content,ts}]}
let sessions=[]
try{
  const raw=JSON.parse(localStorage.getItem(CHAT_KEY))||[]
  sessions=Array.isArray(raw)?raw:[]
}catch(_){sessions=[]}
let activeId=null

// 旧版扁平消息数组 → 迁移成单个会话（兼容之前的 localStorage 格式）
function migrate(){
  if(!Array.isArray(sessions)||sessions.length&&sessions[0].messages)return
  const old=sessions.filter(m=>m&&m.content)
  const msgs=old.map(m=>({role:m.role,content:m.content,ts:m.ts||nowISO()}))
  sessions=msgs.length?[{id:nowISO(),title:titleOf(msgs),updated:msgs.at(-1).ts,messages:msgs}]:[]
  persist()
}
function titleOf(messages){
  const first=messages.find(m=>m.role==='user')
  return first?summary(first.content,12):'新对话'
}

function persist(){
  try{localStorage.setItem(CHAT_KEY,JSON.stringify(sessions))}catch(_){}
}
function cur(){return sessions.find(s=>s.id===activeId)}
function ensureSession(){
  if(cur())return
  const s={id:nowISO(),title:'新对话',updated:nowISO(),messages:[]}
  sessions.unshift(s)
  activeId=s.id
  persist()
}
function renderChat(){
  const s=cur()||{messages:[]}
  $('chat').replaceChildren()
  for(const m of s.messages)ch(m.role,m.content,m.role==='assistant',m)
  if(!s.messages.length){
    const tip=document.createElement('div')
    tip.className='hint'
    tip.textContent='可直接提问，Agent 会自主读取实时监测、设备巡检并调用 LSTM/Transformer 进行预测分析。'
    $('chat').appendChild(tip)
    const chips=document.createElement('div')
    chips.className='quickChips'
    for(const q of [
      '分析当前三区实时风险与异常设备',
      '预测当前分区未来 12 小时走势，必要时给出调控建议',
      '如果今晚室外降温 5 °C 且阴雨 80%，当前分区会怎样？'
    ]){
      const btn=document.createElement('button')
      btn.type='button'
      btn.textContent=q
      btn.onclick=()=>{$('prompt').value=q;send()}
      chips.appendChild(btn)
    }
    $('chat').appendChild(chips)
  }
  $('chat').scrollTop=$('chat').scrollHeight
}
function newChat(){
  const s={id:nowISO(),title:'新对话',updated:nowISO(),messages:[]}
  sessions.unshift(s)
  activeId=s.id
  persist()
  renderChat()
  $('prompt').focus()
}
function clearChat(){
  sessions=[]
  activeId=null
  $('chat').replaceChildren()
  try{localStorage.removeItem(CHAT_KEY)}catch(_){}
  chatTip('全部对话已清空。')
}
async function applyProposal(proposal, card, btn){
  if(proposal.applied || btn.disabled)return
  btn.disabled=true
  btn.textContent='执行中…'
  try{
    const targetHouse=proposal.house || portal.house
    const targetZone=Number.isInteger(proposal.zone)?proposal.zone:zone
    let hourVal=data?.hour
    if(targetHouse!==portal.house || hourVal==null){
      const monRes=await fetch('/monitor?house='+encodeURIComponent(targetHouse))
      if(!monRes.ok)throw Error('无法获取目标温室状态')
      hourVal=(await monRes.json()).hour
    }
    const payload={
      op:'apply_proposal',
      house:targetHouse,
      zone:targetZone,
      hour:hourVal,
      shift:tab==='lab'?+$('shift').value:0,
      rain:tab==='lab'?+$('rain').value:0,
      action_type:proposal.action_type
    }
    if(proposal.controls)payload.controls=proposal.controls
    if(proposal.rules)payload.rules=proposal.rules
    const res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
    if(!res.ok)throw Error('参数校验失败或服务异常')
    const result=await res.json()
    if(result.stale){
      if(targetHouse===portal.house)await request()
      throw Error('仿真状态刚已更新，请再点一次确认执行')
    }
    if(result.error)throw Error(result.error)
    proposal.applied='done'
    persist()
    if(targetHouse===portal.house){
      zone=targetZone
      data=result
      portal.update(result.monitor)
      render()
    }
    renderChat()
  }catch(err){
    btn.disabled=false
    btn.textContent='确认执行'
    let note=card.querySelector('.propErr')
    if(!note){note=document.createElement('div');note.className='propErr';card.appendChild(note)}
    note.textContent=err.message
  }
}
function renderProposals(el, proposals){
  if(!Array.isArray(proposals)||!proposals.length)return
  for(const p of proposals){
    const card=document.createElement('div')
    card.className='proposal'+(p.applied?' '+p.applied:'')
    const head=document.createElement('div')
    head.className='propHead'
    head.innerHTML='<strong>'+esc(p.title||'控制建议')+'</strong><span>'+esc((p.house||portal.house)+'号 · '+(p.zone_code||'ABC'[p.zone]||'')+'区')+'</span>'
    const sum=document.createElement('div')
    sum.className='propSum'
    sum.textContent=p.summary||''
    const why=document.createElement('div')
    why.className='propWhy'
    why.textContent=(p.reason||'')+(p.expected_6h?'（'+p.expected_6h+'）':'')
    card.append(head,sum,why)
    const foot=document.createElement('div')
    foot.className='propAct'
    if(p.applied==='done'){
      const done=document.createElement('span')
      done.className='propState ok'
      done.textContent='已确认执行 · 控制已下发'
      foot.appendChild(done)
    }else if(p.applied==='dismissed'){
      const skip=document.createElement('span')
      skip.className='propState'
      skip.textContent='已忽略'
      foot.appendChild(skip)
    }else{
      const ok=document.createElement('button')
      ok.type='button'
      ok.className='primary'
      ok.textContent='确认执行'
      ok.onclick=()=>applyProposal(p,card,ok)
      const no=document.createElement('button')
      no.type='button'
      no.textContent='忽略'
      no.onclick=()=>{p.applied='dismissed';persist();renderChat()}
      foot.append(ok,no)
    }
    card.appendChild(foot)
    el.appendChild(card)
  }
}
function ch(role,text,isMd,meta){
  const el=document.createElement('div')
  el.className='msg '+role
  if(meta && Array.isArray(meta.tools_used) && meta.tools_used.length){
    const trace=document.createElement('div')
    trace.className='toolTrace'
    const labels=[...new Set(meta.tools_used.map(t=>t.label||t.name))]
    trace.textContent='已调内部数据：'+labels.join(' · ')
    el.appendChild(trace)
  }
  const body=document.createElement('div')
  if(isMd)body.innerHTML=md(text)
  else body.textContent=text
  el.appendChild(body)
  if(meta && meta.proposals)renderProposals(el,meta.proposals)
  $('chat').appendChild(el)
  return el
}
const chatTip=t=>ch('hint',t)

// 轻量 Markdown 渲染
function md(text){
  const inline=s=>s
    .replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g,'$1<em>$2</em>')
  const out=[], codeBuf=[]
  let list=null, inCode=false
  const closeList=()=>{ if(list){out.push('</'+list+'>');list=null} }
  for(const raw of String(text).split('\n')){
    const line=esc(raw), t=line.trim()
    if(t.startsWith('```')){
      if(inCode){out.push('<pre><code>'+codeBuf.join('\n')+'</code></pre>');codeBuf.length=0;inCode=false}
      else inCode=true
      continue
    }
    if(inCode){codeBuf.push(line);continue}
    if(/^#{1,4}\s/.test(t)){closeList();out.push('<h4>'+inline(t.replace(/^#+\s+/,''))+'</h4>');continue}
    if(/^[-*+]\s/.test(t)){if(list!=='ul'){closeList();out.push('<ul>');list='ul'}out.push('<li>'+inline(t.replace(/^[-*+]\s+/,''))+'</li>');continue}
    if(/^\d+[.)]\s/.test(t)){if(list!=='ol'){closeList();out.push('<ol>');list='ol'}out.push('<li>'+inline(t.replace(/^\d+[.)]\s+/,''))+'</li>');continue}
    if(t===''){closeList();out.push('');continue}
    closeList();out.push('<p>'+inline(line)+'</p>')
  }
  if(inCode)out.push('<pre><code>'+codeBuf.join('\n')+'</code></pre>')
  closeList()
  return out.join('')
}

function summary(text,max=14){
  const plain=String(text||'')
    .replace(/```[\s\S]*?```/g,' ').replace(/`([^`]*)`/g,'$1')
    .replace(/[*#>_~|-]/g,' ').replace(/\s+/g,' ').trim()
  return plain.length>max?plain.slice(0,max)+'…':(plain||'(无内容)')
}

function snap(){
  if(!data)return chatTip('数据尚未加载，请稍后再试。')
  ensureSession()
  const last=data.history.at(-1)
  const p=data.forecasts.lstm.slice(0,hours)
  const pv=k=>p.map(v=>v[k]).join(' / ')
  const table=[
    ['仿真时间',last.time.replace('T',' ')+'　(已运行 '+data.hour+' 小时)'],
    ['当前分区',zones[zone]+'　控制模式：'+(data.auto?'自动(预测控制)':'手动')],
    ['告警',data.alerts.length?data.alerts.join('、'):'无'],
    ['室外',fmt(last.outside[0],0)+' °C　'+fmt(last.outside[1],1)+'% RH'],
    ['空气温度',fmt(last.clean[0],0)+' °C'],
    ['相对湿度',fmt(last.clean[1],1)+'%'],
    ['光照强度',fmt(last.clean[2],1)+' klx'],
    ['CO₂ 浓度',fmt(last.clean[3],3)+' ppm'],
    ['土壤墒情',fmt(last.clean[4],1)+'%'],
    ['阈值设置',`温度上限 ${data.rules.temp}°C / 湿度上限 ${data.rules.rh}% / 墒情下限 ${data.rules.soil}%`],
    ['设备状态',controls.map((d,i)=>(data.action[i]?'●':'○')+' '+d).join('　')],
    ['累计用量','用水 '+data.totals[zone][0]+' L　·　用电 '+data.totals[zone][1].toFixed(2)+' kWh'],
    ['未来'+hours+'小时预测(温度°C)',pv(0)],
    ['未来'+hours+'小时预测(湿度%)',pv(1)],
    ['未来'+hours+'小时预测(墒情%)',pv(4)],
  ]
  const rows=table.map(([k,v])=>`${k}：${v}`).join('\n')
  const text=portal.house+' 号温室情况（'+zones[zone]+'）：\n'+rows
  const s=cur()
  s.messages.push({role:'user',content:text,ts:nowISO()})
  if(!s.title||s.title==='新对话')s.title=summary(text,12)
  s.updated=nowISO()
  persist()
  renderChat()
}
async function send(){
  const input=$('prompt').value.trim()
  if(!input)return
  ensureSession()
  const s=cur()
  s.messages.push({role:'user',content:input,ts:nowISO()})
  if(!s.title||s.title==='新对话')s.title=summary(input,12)
  s.updated=nowISO()
  persist()
  renderChat()
  $('prompt').value=''
  $('send').disabled=true
  const bubble=ch('bot','正在查询实时数据与预测模型…')
  try{
    const history=s.messages.map(({role,content})=>({role,content}))
    const context={
      house:portal.house,
      zone,
      hours,
      shift:tab==='lab'?+$('shift').value:0,
      rain:tab==='lab'?+$('rain').value:0,
      tab
    }
    const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({messages:history,context})})
    if(!response.ok)throw Error('接口错误 '+response.status)
    const {reply,tools_used,proposals,mode,model}=await response.json()
    if(mode)setChatMode(mode==='local'?'本地分析':(model||'API'),mode!=='local')
    const entry={role:'assistant',content:reply,ts:nowISO(),tools_used:tools_used||[],proposals:proposals||[]}
    s.messages.push(entry)
    s.updated=nowISO()
    persist()
    renderChat()
  }catch(error){
    bubble.textContent='请求失败：'+error.message
    s.messages.pop()
  }finally{
    $('send').disabled=false
    $('chat').scrollTop=$('chat').scrollHeight
  }
}

// ===== API 设置面板 =====
function setChatMode(text,on){
  const badge=$('chatMode')
  if(!badge)return
  badge.textContent=text
  badge.classList.toggle('on',!!on)
}
function cfgStatus(text,kind){
  const el=$('cfgStatus')
  if(!el)return
  el.textContent=text||''
  el.className='cfgStatus'+(kind?' '+kind:'')
}
function fillPresetModels(key){
  const dl=$('cfgModels')
  dl.replaceChildren()
  const preset=API_PRESETS[key]
  if(!preset)return
  for(const m of preset.models){
    const option=document.createElement('option')
    option.value=m
    dl.appendChild(option)
  }
}
function detectPreset(base){
  const norm=s=>String(s||'').trim().replace(/\/$/,'').toLowerCase()
  for(const [key,preset] of Object.entries(API_PRESETS)){
    if(norm(preset.base)===norm(base))return key
  }
  return ''
}
async function loadApiConfig(){
  try{
    const res=await fetch('/api/config',{cache:'no-store'})
    if(!res.ok)throw Error('HTTP '+res.status)
    apiCfg=await res.json()
  }catch(err){
    apiCfg=null
    cfgStatus('读取配置失败：'+err.message,'err')
    return null
  }
  $('cfgBase').value=apiCfg.base_url||''
  $('cfgModel').value=apiCfg.model||''
  $('cfgTemp').value=apiCfg.temperature??0.4
  $('cfgTokens').value=apiCfg.max_tokens??1536
  $('cfgKey').value=''
  const presetKey=detectPreset(apiCfg.base_url)
  $('cfgPreset').value=presetKey
  fillPresetModels(presetKey)
  $('cfgKey').placeholder=apiCfg.has_key?('已保存 '+apiCfg.api_key_hint+'，留空保持不变'):'未配置'
  $('cfgKeyHint').textContent=apiCfg.has_key
    ?`当前已配置：${apiCfg.api_key_hint}（来源：${apiCfg.key_source==='env'?'环境变量':'配置文件'}）· 请求地址 ${apiCfg.endpoint}`
    :'当前未配置 Key，将使用本地规则分析。支持任意 OpenAI 兼容接口（DeepSeek / OpenAI / Kimi / 通义千问 / 智谱 / Ollama 等）。'
  setChatMode(apiCfg.configured?(apiCfg.model||'API'):'本地分析',apiCfg.configured)
  return apiCfg
}
function cfgPayload(){
  const payload={
    base_url:$('cfgBase').value.trim(),
    model:$('cfgModel').value.trim()
  }
  const temperature=+$('cfgTemp').value
  const maxTokens=+$('cfgTokens').value
  if(Number.isFinite(temperature))payload.temperature=temperature
  if(Number.isFinite(maxTokens))payload.max_tokens=maxTokens
  const key=$('cfgKey').value.trim()
  if(key)payload.api_key=key
  return payload
}
async function saveApiConfig(extra={}){
  cfgStatus('保存中…')
  try{
    const res=await fetch('/api/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...cfgPayload(),...extra})})
    if(!res.ok)throw Error('HTTP '+res.status)
    const result=await res.json()
    if(!result.ok)throw Error(result.error||'保存失败')
    await loadApiConfig()
    cfgStatus(extra.clear_key?'已清除 API Key，将使用本地分析模式':'已保存，新配置即时生效','ok')
  }catch(err){
    cfgStatus('保存失败：'+err.message,'err')
  }
}
async function testApiConfig(){
  cfgStatus('正在测试连接…')
  $('cfgTest').disabled=true
  try{
    const res=await fetch('/api/config/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(cfgPayload())})
    if(!res.ok)throw Error('HTTP '+res.status)
    const result=await res.json()
    if(!result.ok)throw Error(result.error||'连接失败')
    cfgStatus(`连接成功：${result.model} · ${result.latency_ms} ms${result.reply?' · 回复：'+result.reply:''}`,'ok')
  }catch(err){
    cfgStatus('连接失败：'+err.message,'err')
  }finally{
    $('cfgTest').disabled=false
  }
}
function openCfg(){
  $('chat').hidden=true
  $('composer').hidden=true
  $('hist').hidden=true
  $('cfg').hidden=false
  cfgStatus('')
  loadApiConfig()
}
function closeCfg(){
  $('cfg').hidden=true
  $('chat').hidden=false
  $('composer').hidden=false
}
$('cfgBtn').onclick=openCfg
$('cfgBack').onclick=closeCfg
$('cfgPreset').onchange=()=>{
  const key=$('cfgPreset').value
  fillPresetModels(key)
  const preset=API_PRESETS[key]
  if(preset){
    $('cfgBase').value=preset.base
    if(preset.models.length)$('cfgModel').value=preset.models[0]
    cfgStatus('已切换预设，填写 API Key 后建议先「测试连接」再保存','')
  }
}
$('cfgSave').onclick=()=>saveApiConfig()
$('cfgTest').onclick=testApiConfig
$('cfgClear').onclick=()=>{
  if(confirm('清除已保存的 API Key？清除后将使用本地分析模式。'))saveApiConfig({clear_key:true})
}

// ===== 历史对话 =====
function showHistory(){
  $('cfg').hidden=true
  $('chat').hidden=true
  $('composer').hidden=true
  $('hist').hidden=false
  renderHistory()
}
function renderHistory(){
  const q=($('histSearch').value||'').trim().toLowerCase()
  const list=$('histList')
  list.replaceChildren()
  const found=sessions.filter(s=>(!q||(s.title||'').toLowerCase().includes(q)||s.messages.some(m=>m.content&&m.content.toLowerCase().includes(q))))
  if(!found.length){
    const empty=document.createElement('div')
    empty.className='hint';empty.textContent=q?'没有匹配的对话。':'暂无历史对话。'
    list.appendChild(empty)
    return
  }
  found.forEach(s=>{
    const el=document.createElement('button')
    el.className='hitem'
    el.innerHTML='<div class="htime">'+(tsLabel(s.updated)||'—')+' · '+(s.messages.length||0)+' 条</div><div class="hprev">'+esc(s.title||'新对话')+'</div>'
    el.onclick=()=>{
      activeId=s.id
      $('hist').hidden=true
      $('chat').hidden=false
      $('composer').hidden=false
      renderChat()
    }
    list.appendChild(el)
  })
}

$('assistFab').onclick=()=>{
  const box=$('assist')
  const open=box.hidden
  box.hidden=!open
  if(open){
    $('cfg').hidden=true
    $('hist').hidden=true
    $('chat').hidden=false
    $('composer').hidden=false
    ensureSession()
    renderChat()
    if(!apiCfg)loadApiConfig()
    $('prompt').focus()
  }
}
$('assistClose').onclick=()=>$('assist').hidden=true
$('newChat').onclick=newChat
$('snap').onclick=snap
$('send').onclick=send
$('prompt').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send()}
})
$('histBtn').onclick=showHistory
$('histBack').onclick=()=>{
  $('hist').hidden=true
  $('chat').hidden=false
  $('composer').hidden=false
}
$('clearChat').onclick=()=>{clearChat();renderHistory()}
$('histSearch').addEventListener('input',renderHistory)

migrate()
if(sessions.length)activeId=sessions[0].id
