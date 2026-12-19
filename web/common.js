const portal = (() => {
  const el = id => document.getElementById(id)
  const palette = ['#098061','#377ac5','#eba634','#9765cc','#cf6653','#54b6b1']
  const charts = new Map()
  const user = {name:null, acks:[]}
  const state = {snapshot:null, user}
  const route = location.pathname
  const dashboard = route === '/dashboard'
  const header = document.querySelector('header')
  const houses = header.dataset.houses.split(',')
  const url = new URL(location.href)
  const house = [url.searchParams.get('house'),localStorage.getItem('agritwin.house')]
    .find(code=>houses.includes(code)) || houses[0]
  const label = house+' 号温室'
  localStorage.setItem('agritwin.house',house)

  function scoped(path){
    const target = new URL(path,location.href)
    target.searchParams.set('house',house)
    return target.pathname+target.search+target.hash
  }
  history.replaceState(null,'',scoped(location.href))
  const nav = dashboard ? header.querySelector('nav') : document.createElement('nav')
  if (!dashboard) {
    nav.innerHTML = '<a href="/">三维农场</a><a href="/dashboard">温室总览</a><a href="/dashboard#lab">情景推演</a><a href="/dashboard#report">资源报表</a><a href="/chronos_wur/index.html">推理分析</a>'
  }
  nav.insertAdjacentHTML('beforeend','<a href="/alerts">异常检测 <span id="alertCount"></span></a>')
  nav.querySelectorAll('a').forEach(link => link.classList.toggle('active', link.pathname === route))
  header.innerHTML='<div class="wrap bar"><strong><i></i>AgriTwin</strong><a href="/profile" id="person">个人中心</a></div>'
  const picker = document.createElement('select')
  picker.id='house'
  picker.setAttribute('aria-label','选择温室')
  for(const code of houses)picker.add(new Option(code+' 号温室',code))
  picker.value=house
  picker.onchange=()=>{
    const next = new URL(location.href)
    next.searchParams.set('house',picker.value)
    // Alarm links identify observations in one specific house.
    for(const key of ['bed','field','zone','gap','sensor','origin','length','device'])next.searchParams.delete(key)
    location.assign(next)
  }
  el('person').before(picker,nav)
  if(el('houseName'))el('houseName').textContent=label
  for(const link of document.querySelectorAll('a[href^="/"]')){
    if(link.pathname==='/history.csv')link.download='AgriTwin-'+house+'.csv'
    link.href=scoped(link.href)
  }
  header.insertAdjacentHTML('afterend','<aside id="flash" role="alert" hidden><a href="/alerts"></a><button aria-label="关闭提醒">×</button></aside>')
  el('flash').querySelector('button').onclick=()=>{el('flash').hidden=true}
  function warn(text, href='/alerts'){
    const link=el('flash').querySelector('a')
    link.textContent='⚠  '+text+'　查看详情 →'
    link.href=scoped(href)
    el('flash').hidden=false
  }
  async function account(op='me', params={}){
    const response=await fetch('/account',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({op,...params})})
    if(!response.ok)throw Error('账户服务不可用')
    const result=await response.json()
    if(result.error)throw Error(result.error)
    Object.assign(user,result)
    el('person').textContent=user.name ? '●  '+user.name : '个人中心'
    el('person').title='个人中心'
    return user
  }
  const ready=account().catch(()=>warn('账户服务暂时不可用','/profile'))
  function update(snapshot){
    if(state.snapshot && snapshot.hour<state.snapshot.hour)return
    const previous=state.snapshot?.hour
    const previousIds=new Set(state.snapshot?.events.map(e=>e.id))
    state.snapshot=snapshot
    const current=snapshot.events.filter(e=>e.current)
    el('alertCount').textContent=current.length || ''
    const fresh=previous==null?current:snapshot.events.filter(e=>!previousIds.has(e.id))
    if(previous==null || snapshot.hour>previous || fresh.length){
      const first=fresh.find(e=>e.kind==='设备') || fresh.find(e=>e.kind==='采集') || fresh.find(e=>e.kind==='推理') || fresh[0]
      if(first){
        const target=first.kind==='设备'?'/alerts?device='+encodeURIComponent(first.sensor)+'#equipment':'/alerts'
        warn(label+'仿真 · '+first.sensor+' '+first.reason+' · 共 '+fresh.length+' 条新告警',target)
      }
      else el('flash').hidden=true
      document.dispatchEvent(new CustomEvent('farmupdate',{detail:snapshot}))
    }
  }
  let polling=false
  async function poll(){
    if(polling)return
    polling=true
    try{
      const response=await fetch(scoped('/monitor'))
      if(!response.ok) throw Error()
      if(state.offline)el('flash').hidden=true
      update(await response.json())
      state.offline=false
    }catch{
      state.offline=true
      warn('监测服务连接中断，正在重试')
    }finally{polling=false}
  }
  window.addEventListener('pageshow',event=>{
    if(event.persisted)location.reload()
  })
  setInterval(poll,3000)
  if(!dashboard)poll()
  function graph(id,options){
    const target=el(id)
    if(!target.clientWidth)return
    if(!charts.has(id)){
      const chart=echarts.init(target)
      charts.set(id,chart)
      new ResizeObserver(()=>{if(target.clientWidth)chart.resize()}).observe(target)
    }
    const chart=charts.get(id)
    chart.setOption({color:palette,animation:false,textStyle:{fontFamily:'Segoe UI, Microsoft YaHei',color:'#547268'},
      tooltip:{trigger:'axis',confine:true},legend:{bottom:0,icon:'roundRect',itemWidth:14,itemHeight:7},
      ...options},true)
    return chart
  }
  function line(id,times,series,unit='',type='line'){
    return graph(id,{
      grid:{left:54,right:24,top:36,bottom:62},
      xAxis:{type:'category',data:times,axisLabel:{hideOverlap:true},axisLine:{lineStyle:{color:'#c8d9d2'}}},
      yAxis:{type:'value',name:unit,scale:true,splitLine:{lineStyle:{color:'#e7eee9'}}},
      series:Object.entries(series).map(([name,values])=>({
        name,type,data:values.map(v=>v==null?null:+(+v).toFixed(2)),showSymbol:times.length<12,
        smooth:.2,lineStyle:{width:2.4},areaStyle:type==='line'?{opacity:.055}:undefined,
        barMaxWidth:30,itemStyle:type==='bar'?{borderRadius:[4,4,0,0]}:undefined
      }))
    })
  }
  function flow(id,links,unit){
    const data=links.filter(link=>link.value>0)
    const nodes=[...new Set(data.flatMap(link=>[link.source,link.target]))]
    graph(id,{
      legend:{show:false},tooltip:{trigger:'item',confine:true,valueFormatter:v=>v+' '+unit},
      title:data.length?undefined:{text:'此时段没有用量',left:'center',top:'40%'},
      series:[{type:'sankey',top:20,left:12,right:104,bottom:18,nodeWidth:15,nodeGap:22,
        data:nodes.map(name=>({name})),links:data,draggable:false,
        label:{color:'#214c40',fontSize:12},emphasis:{focus:'adjacency'},
        lineStyle:{color:'gradient',curveness:.55,opacity:.35}}]
    })
  }
  function pie(id,counts,center){
    const items=Object.entries(counts).map(([name,value])=>({name,value:+value.toFixed(2)}))
    graph(id,{tooltip:{trigger:'item',confine:true,formatter:'{b} · {c} ({d}%)'},
      title:{text:center,top:'36%',left:'center',textStyle:{color:'#214c40',fontSize:16}},
      series:[{type:'pie',center:['50%','40%'],radius:['45%','69%'],stillShowZeroSum:false,
        label:{show:false},itemStyle:{borderRadius:5,borderWidth:2,borderColor:'#fff'},data:items}],
      legend:{bottom:0,itemWidth:10,formatter:name=>name+'  '+items.find(d=>d.name===name).value}})
  }
  return Object.assign(state,{house,scoped,ready,account,update,poll,warn,line,pie,flow,graph,el})
})()
