const query = new URLSearchParams(location.search)
let selectedBed = [0,1,2,3].find(i=>i===Number(query.get('bed'))) ?? 0
function setBed(area, index){
  if(busy)return
  selectedBed=index
  selectZone(area)
}
function plotFarm(){
  const {line,pie}=portal
  const rows=data.monitor.zones.map(zoneRows=>zoneRows.slice(-24))
  const times=rows[0].map(r=>r.time.slice(11))
  const total=(items,f)=>items.reduce((sum,r)=>sum+f(r),0)
  if(tab==='report'){
    const all=rows.flat()
    const powers=[.35,.12,.45]
    pie('energyPie',Object.fromEntries(powers.map((power,i)=>[devices[i],total(all,r=>r.controls[i]*power)])),'kWh')
    pie('waterPie',Object.fromEntries(rows.map((items,i)=>[zones[i],total(items,r=>r.usage[0])])),'L')
    const links=rows.flatMap((items,zoneIndex)=>powers.map((power,i)=>({
      source:zones[zoneIndex],target:devices[i],value:+total(items,r=>r.controls[i]*power).toFixed(2)
    })))
    portal.flow('powerFlow',links,'kWh')
    const hourly=times.map((_,j)=>total(rows,items=>items[j].usage[1]))
    line('energyLine',times,{'全棚耗电':hourly},'kWh','bar')
    return
  }
  if(tab!=='home')return
  const last=rows[zone].at(-1)
  const label=(i,j)=>'ABC'[i]+'0'+(j+1)
  const reading=v=>v==null?'丢包':v.toFixed(1)+'%'
  buttons('bedSelect',last.probes.map((v,j)=>label(zone,j)+' · '+reading(v)),selectedBed,j=>setBed(zone,j))
  const beds=rows.flatMap((items,i)=>items.at(-1).probes.map((v,j)=>label(i,j)+'　'+reading(v)))
  buttons('bedmap',beds,zone*4+selectedBed,i=>setBed(Math.floor(i/4),i%4))
  Array.from($('bedmap').children).forEach((b,i)=>b.classList.toggle('bad',beds[i].includes('丢包')))
  const bed=label(zone,selectedBed)
  $('bedName').textContent=bed+'-WC · 虚拟墒情探头'
  $('probeText').textContent=bed+' 床　'+reading(last.probes[selectedBed])+'　·　同区共用设备'
  const zoneLines=Object.fromEntries(rows.map((items,i)=>[zones[i],items.map(r=>r.clean[metric])]))
  $('fieldName').textContent='三区'+names[metric]+'对比'
  line('zoneLine',times,zoneLines,units[metric])
  const local=rows[zone]
  line('soilLine',times,{[bed]:local.map(r=>r.probes[selectedBed]),'分区均值':local.map(r=>r.clean[4])},'%')
  const inRange=local.filter(r=>!r.alerts.length).length
  pie('healthPie',{'达标':inRange,'超限':24-inRange},(100*inRange/24).toFixed(0)+'% 达标')
  pie('runningPie',Object.fromEntries(devices.map((d,i)=>[d,total(local,r=>r.controls[i])])),'设备小时')
  line('airLine',times,{'棚内':local.map(r=>r.clean[0]),'室外':data.history.slice(-24).map(r=>r.outside[0])},'°C')
}
document.addEventListener('farmupdate',e=>{
  if(typeof data!=='undefined' && data && !busy && e.detail.hour>data.hour)request()
})
