const channels={
  Tair:'棚内温度 °C', Rhair:'棚内湿度 %', VentLee:'背风开窗 %', Ventwind:'迎风开窗 %',
  AssimLight:'人工补光', Tout:'室外温度 °C', Iglob:'室外总辐射', Rhout:'室外湿度 %',
  Windsp:'风速', CO2air:'CO₂ 浓度 ppm', Tot_PAR:'光合有效辐射', EnScr:'节能幕帘 %',
  PipeLow:'低位管温 °C', WC_slab1:'基质含水量 1 %', WC_slab2:'基质含水量 2 %',
  EC_slab1:'基质电导率 1', EC_slab2:'基质电导率 2', t_slab1:'基质温度 1 °C', t_slab2:'基质温度 2 °C'
}
function setupChannels(){
  const selector=document.getElementById('channel')
  for(const [key,label] of Object.entries(channels))selector.add(new Option(label+' · '+key,key))
  selector.value='Iglob'
  const field=new URLSearchParams(location.search).get('sensor')
  if(Object.hasOwn(channels,field))selector.value=field
}
function observations(){
  const range=+byId('range').value
  const selected=byId('channel').value
  const records=historyRows.filter(r=>r.zone===zoneSelect.value)
  const index=records.findIndex(r=>r.hour_start===originSelect.value)
  const slice=records.slice(index-range,index+6)
  const ticks=slice.map(r=>r.hour_start.slice(5,16))
  const values=key=>slice.map(r=>r[key]===''||r[key]==null?null:+r[key])
  const avg=arr=>arr.reduce((sum,v)=>sum+v,0)/arr.length
  const describe=key=>{
    const series=values(key)
    const valid=series.filter(v=>v!=null)
    const initial=series[range-1]
    return [channels[key],key,initial==null?'缺测':number(initial),
      ...[Math.min(...valid),avg(valid),Math.max(...valid)].map(v=>valid.length?number(v):'—'),
      valid.length+' / '+series.length]
  }
  const info=describe(selected)
  byId('channelSummary').textContent='起报前一小时 '+info[2]+'　均值 '+info[4]+'　有效小时 '+info[6]
  byId('period').textContent=zoneSelect.value+'　'+ticks[0]+' 至 '+ticks.at(-1)+
    ' · 按小时起点显示，含起报后 6 小时实测供对照。空白表示样本不足。新增通道只用于回放。'
  makeTable('samples',['观测项','字段','起报前','最低','均值','最高','有效小时'],
    Object.keys(channels).map(key=>({selected:key===selected,values:describe(key)})))
  function lines(id,keys,unit){
    const chart=portal.line(id,ticks,Object.fromEntries(keys.map(k=>[channels[k],values(k)])),unit)
    chart?.setOption({series:[{markLine:{symbol:'none',silent:true,label:{formatter:'起报',position:'insideEndTop'},
      lineStyle:{color:'#b87c23'},data:[{xAxis:ticks[range]}]}}]})
  }
  lines('observed',[selected],selected)
  lines('temperature',['Tair','Tout','t_slab1','t_slab2'],'°C')
  lines('humidity',['Rhair','Rhout'],'%')
  lines('substrate',['WC_slab1','WC_slab2'],'%')
  lines('ventilation',['VentLee','Ventwind','EnScr'],'%')
}
function matrix(key){
  const dates=[...new Set(forecasts.map(r=>r.origin.slice(5,10)))]
  const zones=[...new Set(forecasts.map(r=>r.zone))]
  const cells=new Map()
  for(const row of forecasts){
    const day=row.origin.slice(5,10)
    const id=row.zone+day
    if(!cells.has(id))cells.set(id,{sum:0,n:0,max:-1,x:dates.indexOf(day),y:zones.indexOf(row.zone)})
    const cell=cells.get(id)
    const error=Math.abs(row[key]-row.actual)
    cell.sum+=error
    cell.n++
    if(error>cell.max){cell.max=error;cell.origin=row.origin}
  }
  const points=[...cells.values()].map(c=>({value:[c.x,c.y,+(c.sum/c.n).toFixed(3)],origin:c.origin}))
  const chart=portal.graph('matrix',{
    grid:{top:8,left:110,right:9,bottom:65},legend:{show:false},
    tooltip:{trigger:'item',confine:true,formatter:p=>zones[p.value[1]]+' · '+dates[p.value[0]]+'　'+p.value[2]+' °C'},
    xAxis:{type:'category',data:dates,axisLabel:{hideOverlap:true}},yAxis:{type:'category',data:zones},
    visualMap:{min:0,max:Math.ceil(Math.max(...points.map(p=>p.value[2]))),dimension:2,
      orient:'horizontal',left:'center',bottom:0,text:['高','低'],inRange:{color:['#d5f2e1','#5cb296','#facc76','#d45735']}},
    series:[{type:'heatmap',data:points,itemStyle:{borderColor:'#fff',borderWidth:2}}]
  })
  if(!chart)return
  chart.off('click')
  chart.on('click',p=>{
    zoneSelect.value=zones[p.value[1]]
    originSelect.value=p.data.origin
    renderWindow()
    window.scrollTo({top:0,behavior:'smooth'})
  })
}
function insights(rows,median,actual,low,high){
  const length=lengthSelect.value
  const key='p50_'+length
  const residual=median.map((v,i)=>v-actual[i])
  const abs=residual.map(Math.abs)
  const covered=actual.filter((v,i)=>low[i]<=v && v<=high[i]).length
  const max=Math.max(...abs)
  const first=abs.indexOf(max)
  const statistics={'窗口 MAE':temp(abs.reduce((a,b)=>a+b,0)/6),'最大绝对误差':temp(max),
    '区间覆盖':covered+' / 6','P90 最高温':temp(Math.max(...high))}
  byId('windowStats').innerHTML=Object.entries(statistics).map(([k,v])=>'<div>'+k+'<b>'+v+'</b></div>').join('')
  const warning=byId('replayWarning')
  const message=[]
  if(max>3)message.push('历史推理偏差 · '+zoneSelect.value+' / Tair · +'+(first+1)+' h 相差 '+temp(max))
  if(Math.max(...actual)>28 && Math.max(...median)<=28)message.push('P50 未提示本窗口的实测高温')
  warning.textContent=message.join('　｜　')
  portal.line('residuals',rows.map(r=>'+'+r.lead+' h'),{'P50 偏差':residual},'°C','bar')
  const zoneErrors=forecasts.filter(r=>r.zone===zoneSelect.value).map(r=>Math.abs(r[key]-r.actual))
  const n=zoneErrors.filter(e=>e<=1).length
  const large=zoneErrors.filter(e=>e>3).length
  portal.pie('errorPie',{'≤1°C':n,'1–3°C':zoneErrors.length-n-large,'>3°C':large},zoneErrors.length+' 小时')
  const lead=rows.map(r=>r.lead)
  const stats=Object.fromEntries(Object.entries(models).map(([model,label])=>[label,
    lead.map(h=>+scores.find(s=>s.scope===h && s.model===model).mae)]))
  portal.line('leadChart',lead.map(h=>'+'+h+' h'),stats,'°C')
  const alarm=alerts.find(a=>a.model==='p90_'+length)
  portal.pie('alarmPie',{'命中':+alarm.hits,'漏报':+alarm.misses,'误报':+alarm.false_alarms,
    '正确未报':alarm.eligible-alarm.hits-alarm.misses-alarm.false_alarms},alarm.eligible+' 窗')
  const negatives=alarm.eligible-alarm.hits-alarm.misses-alarm.false_alarms
  portal.flow('alarmFlow',[
    {source:'P90 发出预警',target:'命中 '+alarm.hits,value:+alarm.hits},
    {source:'P90 发出预警',target:'误报 '+alarm.false_alarms,value:+alarm.false_alarms},
    {source:'P90 未预警',target:'漏报 '+alarm.misses,value:+alarm.misses},
    {source:'P90 未预警',target:'正确未报 '+negatives,value:negatives}
  ],'个窗口')
  observations()
  matrix(key)
}
