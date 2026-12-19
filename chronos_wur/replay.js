const byId = id => document.getElementById(id)
const lengthSelect = byId('length')
const zoneSelect = byId('room')
const originSelect = byId('origin')
const models = {
  p50_168: 'Chronos · 7 天', p50_24: 'Chronos · 24 小时',
  persistence: '持续值', yesterday: '昨日同期'
}
const number = value => Number(value).toFixed(2)
const temp = value => number(value) + ' °C'
const percent = value => (value * 100).toFixed(1) + '%'
let scores, forecasts, alerts, historyRows

// These generated CSVs contain only identifiers, timestamps and numeric fields.
async function readTable(name) {
  const response = await fetch(name + '.csv')
  if (!response.ok) throw Error(name)
  const [header, ...lines] = (await response.text()).trim().split(/\r?\n/)
  const columns = header.split(',')
  return lines.map(line => {
    const values = line.split(',')
    return Object.fromEntries(columns.map((key,i) => [key, values[i]]))
  })
}

function makeTable(id, columns, rows) {
  const table = document.createElement('table')
  const header = table.createTHead().insertRow()
  columns.forEach(text => {
    const th = document.createElement('th')
    th.textContent = text
    header.append(th)
  })
  const body = table.createTBody()
  rows.forEach(({selected, values}) => {
    const tr = body.insertRow()
    if (selected) tr.className = 'chosen'
    values.forEach(value => {tr.insertCell().textContent = value})
  })
  byId(id).replaceChildren(table)
}

function displayStats() {
  const selected = 'p50_' + lengthSelect.value
  const rows = Object.entries(models).map(([key, label]) => {
    const row = scores.find(r => r.scope === 'all' && r.model === key)
    return {selected: key === selected, values: [label, number(row.mae), number(row.rmse),
      row.coverage ? percent(row.coverage) : '—', row.width ? number(row.width) : '—']}
  })
  makeTable('summary', ['预测方法','MAE (°C)','RMSE (°C)','区间覆盖率','平均区间宽度 (°C)'], rows)
  const hours = [1,2,3,4,5,6]
  makeTable('errors', ['预测方法', ...hours.map(h => '+' + h + ' h')],
    Object.entries(models).map(([key,label]) => ({
      selected: key === selected,
      values: [label, ...hours.map(h => number(scores.find(r => +r.scope === h && r.model === key).mae))]
    })))
  makeTable('warnings', ['预警依据','符合条件的窗口','命中','漏报','误报'],
    alerts.filter(r => !r.model.includes('_') || r.model.endsWith('_' + lengthSelect.value)).map(r => ({
      selected: r.model === selected,
      values: [models[r.model] && !r.model.includes('_') ? models[r.model] :
        'Chronos · ' + r.model.slice(0,3).toUpperCase(), r.eligible, r.hits, r.misses, r.false_alarms]
    })))
}

function renderWindow() {
  const origin = originSelect.value
  localStorage.setItem('agritwin.replay.'+portal.house,JSON.stringify({
    zone:zoneSelect.value,origin,length:lengthSelect.value
  }))
  const filter = r => r.zone === zoneSelect.value
  const rows = forecasts.filter(r => filter(r) && r.origin === origin)
  const past = historyRows.filter(r => filter(r) && r.hour_start < origin).slice(-6).map(r => +r.Tair)
  const values = key => rows.map(r => Number(r[key]))
  const median = values('p50_' + lengthSelect.value)
  const low = values('p10_' + lengthSelect.value)
  const high = values('p90_' + lengthSelect.value)
  const actual = values('actual')
  const start = Number(origin.slice(11,13))
  const time = i => String((start + i - 5 + 24) % 24).padStart(2,'0') + ':00'
  const crossing = series => {
    const index = series.findIndex(v => v > 28)
    return index < 0 ? '未超限' : time(index + 6)
  }
  const peaks = [
    ['P50 预测峰值',temp(Math.max(...median))], ['实测峰值',temp(Math.max(...actual))],
    ['P50 首次超限',crossing(median)], ['实测首次超限',crossing(actual)]
  ]
  byId('outcome').replaceChildren(...peaks.map(([label, value]) => {
    const div = document.createElement('div')
    div.textContent = label
    const b = document.createElement('b')
    b.textContent = value
    div.append(b)
    return div
  }))
  const lines = [
    {name:'实测棚温', color:'#183f34', points:past.concat(actual), offset:0},
    {name:'Chronos P50', color:'#1069cd', points:median, offset:6},
    {name:'持续值', color:'#b07926', points:values('persistence'), offset:6},
    {name:'昨日同期', color:'#9263bb', points:values('yesterday'), offset:6}
  ]
  draw(lines, low, high, time)
  insights(rows,median,actual,low,high)
}

function draw(lines, low, high, time) {
  const canvas = byId('forecast')
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = w * 2
  canvas.height = h * 2
  const ctx = canvas.getContext('2d')
  ctx.scale(2,2)
  const values = [...lines.flatMap(l => l.points), ...low, ...high, 28]
  const min = Math.floor(Math.min(...values) - 1)
  const max = Math.ceil(Math.max(...values) + 1)
  const x = i => 38 + (w - 65) * i / 11
  const y = t => h - 30 - (h - 62) * (t - min) / (max - min)
  ctx.font = '12px Segoe UI, Microsoft YaHei'
  ctx.fillStyle = '#f3f8ff'
  ctx.fillRect(x(5), 0, w - x(5), h - 30)
  ctx.fillStyle = '#426c9b'
  ctx.fillText('起报 → 未来 6 小时',x(5)+9,17)
  ctx.fillStyle = '#617971'
  ctx.fillText('历史实测 · °C', x(0),17)
  ctx.textAlign = 'right'
  for (let i=0; i<=4; i++) {
    const t = min + i*(max-min)/4
    ctx.fillStyle='#dce8e4'
    ctx.fillRect(x(0),y(t),w-54,1)
    ctx.fillStyle='#617971'
    ctx.fillText(t.toFixed(1),32,y(t)+4)
  }
  ctx.textAlign = 'center'
  for (let i=0; i<12; i++) {
    if (w>580 || i%2) ctx.fillText(time(i),x(i),h-8)
  }
  ctx.beginPath()
  high.forEach((v,i) => ctx.lineTo(x(i+6),y(v)))
  low.slice().reverse().forEach((v,i) => ctx.lineTo(x(11-i),y(v)))
  ctx.fillStyle = '#478ee636'
  ctx.fill()
  ctx.setLineDash([4,4])
  ctx.strokeStyle='#db6a52'
  ctx.beginPath()
  ctx.moveTo(x(0),y(28))
  ctx.lineTo(x(11),y(28))
  ctx.stroke()
  for (const line of [...lines].reverse()) {
    ctx.beginPath()
    ctx.strokeStyle=line.color
    ctx.lineWidth=lines.indexOf(line)<2 ? 2.6 : 1.6
    ctx.setLineDash(lines.indexOf(line)<2 ? [] : [6,4])
    line.points.forEach((v,i) => ctx.lineTo(x(i+line.offset), y(v)))
    ctx.stroke()
    if (lines.indexOf(line)<2) line.points.forEach((v,i) => {
      ctx.beginPath()
      ctx.arc(x(i+line.offset),y(v),3,0,Math.PI*2)
      ctx.fillStyle=line.color
      ctx.fill()
    })
  }
  byId('legend').replaceChildren(...[...lines,{name:'P10–P90',color:'#adcef6'}].map(l => {
    const label=document.createElement('span')
    const mark=document.createElement('span')
    mark.className='swatch'
    mark.style.background=l.color
    label.append(mark,l.name)
    return label
  }))
  const tip=byId('tip')
  tip.hidden=true
  canvas.onpointermove = e => {
    const i = Math.min(11, Math.max(0, Math.round((e.offsetX-38)*11/(w-65))))
    const details = lines.filter(l => i>=l.offset).map(l => l.name+'  '+temp(l.points[i-l.offset]))
    if (i>=6) details.push('P10–P90  '+number(low[i-6])+' ~ '+temp(high[i-6]))
    tip.textContent=[time(i), ...details].join('\n')
    tip.hidden=false
    tip.style.left=Math.max(0, Math.min(w-tip.offsetWidth, x(i)+10))+'px'
  }
  canvas.onpointerleave=()=>{tip.hidden=true}
}

async function init() {
  [scores, forecasts, alerts, historyRows] = await Promise.all(
    ['metrics','predictions','alerts','hourly'].map(readTable))
  for (const zone of new Set(forecasts.map(r => r.zone))) zoneSelect.add(new Option(zone,zone))
  for (const date of new Set(forecasts.map(r => r.origin))) originSelect.add(new Option(date.slice(0,16),date))
  const query=new URLSearchParams(location.search)
  const extra = await readTable('telemetry')
  const lookup=new Map(extra.map(r=>[r.zone+r.hour_start,r]))
  for(const row of historyRows)Object.assign(row,lookup.get(row.zone+row.hour_start))
  zoneSelect.value='Reference'
  originSelect.value='2020-05-02 06:00:00'
  const saved=JSON.parse(localStorage.getItem('agritwin.replay.'+portal.house)||'{}')
  for(const [field,select] of [['zone',zoneSelect],['origin',originSelect],['length',lengthSelect]]){
    const value=query.get(field) ?? saved[field]
    if(Array.from(select.options).some(o=>o.value===value))select.value=value
  }
  if(query.has('gap')){
    const target=Array.from(originSelect.options).find(o=>o.value.slice(0,16)>=query.get('gap'))
    originSelect.selectedIndex=target?.index ?? originSelect.options.length-1
    byId('range').value='168'
  }
  setupChannels()
  byId('results').hidden=false
  displayStats()
  renderWindow()
  byId('loading').hidden=true
  byId('miss').onclick = () => {
    zoneSelect.value = 'Reference'
    originSelect.value = '2020-05-07 12:00:00'
    lengthSelect.value = '168'
    displayStats()
    renderWindow()
  }
  if (location.hash === '#case') byId('miss').click()
  lengthSelect.onchange = () => {displayStats(); renderWindow()}
  zoneSelect.onchange = originSelect.onchange = renderWindow
  byId('range').onchange=byId('channel').onchange=renderWindow
  if(query.has('gap'))byId('period').scrollIntoView()
  window.addEventListener('resize',renderWindow)
}
init().catch(error => {
  byId('loading').textContent = '无法读取完整结果，请通过 AgriTwin 本地服务打开回放。'
  console.error(error)
})
