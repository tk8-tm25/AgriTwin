const inspection = (() => {
  const {el}=portal
  const faults={
    offline:'无数据返回',stuck:'读数冻结',range:'读数超出量程',drift:'读数偏移',
    timeout:'执行器无回执',mismatch:'指令与反馈不一致'
  }
  let selected=new URLSearchParams(location.search).get('device')
  let inventory=[]
  let busy=false
  const type=d=>d.index<9?'传感器':'执行器'
  const time=t=>t?t.slice(5).replace('T',' '):'近 50 次无回传'
  function node(tag,text,cls=''){
    const element=document.createElement(tag)
    element.textContent=text
    element.className=cls
    return element
  }
  function boardHref(d){
    const query=new URLSearchParams({zone:d.zone,house:portal.house})
    if(d.index<5)query.set('field',d.sensor.split('-')[1])
    else if(d.index<9){query.set('bed',d.index-5);query.set('field','WC')}
    return '/dashboard?'+query
  }
  function renderChart(d){
    const points=d.series||[]
    const times=points.map(p=>p[0].slice(11))
    if(d.index>=9){
      el('deviceChartTitle').textContent='近 12 次指令与回执对比'
      portal.graph('deviceChart',{
        grid:{left:44,right:16,top:18,bottom:42},
        xAxis:{type:'category',data:times,axisLabel:{hideOverlap:true},axisLine:{lineStyle:{color:'#c8d9d2'}}},
        yAxis:{type:'value',min:0,max:1,interval:1,axisLabel:{formatter:v=>v?'开':'关'},splitLine:{lineStyle:{color:'#e7eee9'}}},
        tooltip:{trigger:'axis',confine:true,formatter:items=>items[0].axisValue+'<br>'+items.map(it=>
          it.marker+it.seriesName+'：'+(it.value==null?'未回传':it.value?'开':'关')).join('<br>')},
        series:[
          {name:'控制指令',type:'line',step:'middle',data:points.map(p=>p[1]),lineStyle:{width:2},symbolSize:5},
          {name:'实际回执',type:'line',step:'middle',data:points.map(p=>p[2]),lineStyle:{width:2,type:'dashed'},symbolSize:6}
        ]
      })
      return
    }
    el('deviceChartTitle').textContent='近 12 次采样与参考对比'+(d.unit?'（'+d.unit+'）':'')
    const series=d.index<5
      ?{'原始采样':points.map(p=>p[1]),'滤波估计':points.map(p=>p[2]),
        ...(points.some(p=>p[3]!=null)?{'模拟参考':points.map(p=>p[3])}:{})}
      :{'床级探头':points.map(p=>p[1]),'分区墒情':points.map(p=>p[2])}
    portal.graph('deviceChart',{
      grid:{left:48,right:16,top:18,bottom:42},
      xAxis:{type:'category',data:times,axisLabel:{hideOverlap:true},axisLine:{lineStyle:{color:'#c8d9d2'}}},
      yAxis:{type:'value',scale:true,splitLine:{lineStyle:{color:'#e7eee9'}}},
      series:Object.entries(series).map(([name,values],idx)=>({
        name,type:'line',data:values,showSymbol:idx===0,symbolSize:5,connectNulls:false,
        smooth:idx>0?.2:0,lineStyle:{width:idx===2?1.5:2.2,type:idx===2?'dashed':'solid'}
      }))
    })
  }
  function select(sensor, redraw=true){
    if(!sensor)return
    selected=sensor
    el('deviceMessage').textContent=''
    el('diagnosticTest').open=false
    if(el('onlyFaults').checked){
      const match=inventory.find(d=>d.sensor===sensor)
      if(match && !match.status)el('onlyFaults').checked=false
    }
    const url=new URL(location.href)
    url.searchParams.set('device',selected)
    history.replaceState(null,'',url)
    if(redraw && inventory.length)render(inventory)
  }
  function render(devices){
    inventory=devices
    const count=devices.filter(d=>d.status).length
    const activeFaults=devices.filter(d=>d.fault).length
    const stats={'本棚设备':devices.length,'本次正常':devices.length-count,
      '异常传感器':devices.filter(d=>d.status&&d.index<9).length,
      '异常执行器':devices.filter(d=>d.status&&d.index>=9).length}
    el('deviceStats').replaceChildren(...Object.entries(stats).map(([k,v])=>{
      const card=node('div',k)
      card.append(node('b',v))
      return card
    }))
    el('clearFaults').hidden=!activeFaults
    el('clearFaults').textContent='清除本棚 '+activeFaults+' 项模拟故障'
    const query=el('deviceSearch').value.toUpperCase().trim()
    const visible=devices.filter(d=>
      (!el('deviceArea').value||el('deviceArea').value===d.zone)&&
      (!el('deviceType').value||el('deviceType').value===type(d))&&
      (!el('onlyFaults').checked||d.status)&&
      (d.sensor+' '+d.name+' '+d.status+' '+(d.fault?'模拟':'')).toUpperCase().includes(query)
    ).sort((a,b)=>(Number(!!b.status)-Number(!!a.status))||(Number(!!b.fault)-Number(!!a.fault)))
    if(!selected)selected=visible[0]?.sensor
    el('deviceCount').textContent=visible.length+' / '+devices.length+' 台'
    const current=devices.find(d=>d.sensor===selected)
    el('deviceList').replaceChildren(...visible.map(d=>{
      const button=node('button','',d.sensor===selected?'selected':'')
      button.disabled=busy
      const nameCell=node('span',d.name,'deviceName')
      if(d.fault)nameCell.append(node('em','模拟','simTag'))
      button.append(node('b',d.sensor),nameCell,node('span',d.detail,'reading'),
        node('span',d.status || '正常',d.status?'tag':'ok'))
      button.onclick=()=>{
        select(d.sensor)
        if(innerWidth<=900)el('devicePanel').scrollIntoView({block:'start'})
      }
      return button
    }))
    if(!visible.length)el('deviceList').append(node('p','没有匹配的设备'))
    const filteredOut=!visible.includes(current)
    if(filteredOut&&!busy&&visible.length){
      selected=visible[0].sensor
      el('deviceMessage').textContent=''
      return render(devices)
    }
    el('devicePanel').hidden=!current || (filteredOut&&!busy)
    if(el('devicePanel').hidden)return
    const d=current
    el('deviceTitle').textContent=d.sensor+' · '+d.name
    el('deviceState').className=d.status?'tag':'ok'
    el('deviceState').textContent=d.status||'正常'
    el('deviceLocation').textContent=portal.house+' 号温室 / '+d.zone+' 区 / 模拟'+type(d)
    el('deviceReading').replaceChildren(node('b',d.detail),
      node('div','上次回传 '+time(d.last)+'　连续异常 '+(d.streak===50?'≥50':d.streak)+' 次','subtle'))
    el('suggestion').textContent=d.advice
    el('suggestion').className=d.status?'hint bad':'hint'
    el('deviceBoard').href=boardHref(d)
    renderChart(d)
    el('deviceHistory').replaceChildren(...d.timeline.slice().reverse().map(([stamp,value,reason])=>{
      const row=node('div','')
      row.append(node('time',time(stamp)),node('span',value),node('span',reason||'正常',reason?'tag':'ok'))
      return row
    }))
    const options=d.index<9?['offline','stuck','range','drift']:['timeout','mismatch']
    const picker=el('deviceFault')
    if(picker.dataset.owner!==d.sensor){
      picker.dataset.owner=d.sensor
      picker.replaceChildren(...options.map(k=>new Option(faults[k],k)))
    }
    el('simulationActive').hidden=!d.fault
    el('diagnosticTest').hidden=!!d.fault
    el('faultName').textContent='模拟中 · '+(faults[d.fault]||'')+'。故障将持续至解除。'
    el('retest').textContent='复检并推进 1 小时'
  }

  async function runAction(payload, summary){
    if(busy)return
    busy=true
    const locked=['house','trace','restore','injectDevice','retest','clearFaults','deviceArea','deviceType','onlyFaults','deviceSearch','live','archive']
    locked.forEach(id=>el(id).disabled=true)
    render(inventory)
    el('deviceMessage').textContent='正在采样…'
    try{
      const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
      if(!response.ok)throw Error('采样失败，请检查本地服务')
      const data=await response.json()
      if(data.stale){await portal.poll();throw Error('其他页面已更新，请重新核对设备。')}
      const fresh=data.monitor.devices.find(d=>d.sensor===selected)
      if(fresh && !fresh.status)el('onlyFaults').checked=false
      portal.update(data.monitor)
      el('deviceMessage').textContent=summary(fresh)
    }catch(e){el('deviceMessage').textContent=e.message}
    finally{
      busy=false
      locked.forEach(id=>el(id).disabled=false)
      render(portal.snapshot.devices)
    }
  }
  function sample(fault){
    const device=inventory.find(d=>d.sensor===selected)
    if(!device)return
    const payload={op:'advance',count:1,house:portal.house,zone:'ABC'.indexOf(device.zone),
      hour:portal.snapshot.hour,shift:0,rain:0}
    if(fault!==undefined)Object.assign(payload,{op:'device',index:device.index,fault})
    return runAction(payload, fresh=>{
      let note=''
      if(fresh && fresh.fault==='stuck' && !fresh.status){
        note=fresh.index===2 && fresh.detail.startsWith('0.00')
          ?'，夜间光照持续为 0 不计为卡死，待非零读数连续三次相同时触发。'
          :'，冻结判定需要连续三次相同的有效读数。'
      }
      return selected+' 本次检测 · '+(fresh?.status||'正常')+note
    })
  }
  for(const id of ['deviceSearch','deviceArea','deviceType','onlyFaults']){
    el(id).oninput=()=>{el('deviceMessage').textContent='';render(inventory)}
  }
  el('trace').onclick=async()=>{
    await selectMode('live')
    el('search').value=selected
    el('kind').value='设备'
    el('search').dispatchEvent(new Event('input'))
    el('eventLog').scrollIntoView()
  }
  el('retest').onclick=()=>sample()
  el('injectDevice').onclick=()=>sample(el('deviceFault').value)
  el('restore').onclick=()=>sample('')
  el('clearFaults').onclick=()=>runAction(
    {op:'clear_faults',house:portal.house,zone:0,hour:portal.snapshot.hour,shift:0,rain:0},
    ()=>'已清除本棚全部模拟故障并推进 1 小时完成复检。'
  )
  return {render,select}
})()
