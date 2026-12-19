const {el}=portal
function display(){
  const {name,created,acks}=portal.user
  el('auth').hidden=!!name
  el('me').hidden=!name
  if(name){
    el('username').textContent=name
    el('joined').textContent='注册时间　'+new Date(created*1000).toLocaleString('zh-CN')
    el('count').textContent='全部温室及历史回放累计确认 '+acks.length+' 条告警'
  }
}
async function act(op,params){
  try{
    await portal.account(op,params)
    el('auth').reset()
    el('feedback').textContent=op==='logout'?'已退出登录':''
    display()
  }catch(e){el('feedback').textContent=e.message}
}
el('auth').onsubmit=e=>{
  e.preventDefault()
  act(e.submitter.value,Object.fromEntries(new FormData(e.target)))
}
el('logout').onclick=()=>act('logout')
portal.ready.then(display)
