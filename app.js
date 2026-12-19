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
  try{
    const payload={op,zone,hour:data?.hour,shift:tab==='lab'?$('shift').value:0,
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
  $('outside').textContent='室外 '+fmt(last.outside[0])+' °C　'+fmt(last.outside[1])+'% RH'
  buttons('zones',zones,zone,selectZone)
  $('metrics').innerHTML=names.map((name,i)=>'<button class="'+(i===metric?'active':'')+'">'+name+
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
    '</em><div>'+name+'</div><span>'+(data.action[i]?'已开启':'已关闭')+'</span><button role="switch" aria-label="'+name+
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
