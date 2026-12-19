function drawGarden(zone, actions, selectedBed) {
  const ctx = document.querySelector('#scene').getContext('2d')
  ctx.setTransform(2,0,0,2,0,0)
  ctx.clearRect(0,0,800,320)
  const project = ([x,y,z=0]) => [66+166*x+87*y,177+35*x-40*y-z]
  function path(points, fill, stroke, width=1) {
    ctx.beginPath()
    points.forEach((p,i) => ctx[i?'lineTo':'moveTo'](...project(p)))
    if (fill) { ctx.fillStyle=fill; ctx.fill() }
    if (stroke) { ctx.strokeStyle=stroke; ctx.lineWidth=width; ctx.stroke() }
  }
  function block(x,y,w,d,z,h,top,front,side) {
    const a=[x,y,z], b=[x+w,y,z], c=[x+w,y+d,z], e=[x,y+d,z]
    path([a,b,[x+w,y,z-h],[x,y,z-h]],front)
    path([b,c,[x+w,y+d,z-h],[x+w,y,z-h]],side)
    path([a,b,c,e],top)
  }
  for(let i=-10;i<22;i++){
    path([[i/4,-3],[i/4,5]],null,'#b4ccbe45',.7)
    path([[-2,i/4],[5,i/4]],null,'#b4ccbe45',.7)
  }
  ctx.shadowColor='#153d3440'
  ctx.shadowBlur=30
  ctx.shadowOffsetY=19
  block(-.05,-.06,3.1,2.12,-7,12,'#94ac9f','#859f95','#6d8b80')
  ctx.shadowColor='transparent'
  block(-.05,-.06,3.1,2.12,0,9,'#dbe4d9','#bdcfc6','#9fbaac')
  function frame(x) {
    return [[x,0,0],[x,0,65],[x,1,104],[x,2,65],[x,2,0]]
  }
  function rail(points) {
    path(points,null,'#688b827c',4)
    path(points,null,'#fff',2.3)
  }
  path([[0,2],[3,2],[3,2,65],[0,2,65]],'#9fcdcc61')
  path(frame(0),'#abd7d161')
  for(let x=0;x<=3;x+=.5) rail([[x,2],[x,2,65]])
  for(const h of [10,34,65]) rail([[0,2,h],[3,2,h]])
  let seed=65537
  const random=()=> (seed=seed*16807%2147483647)/2147483647
  for(let k=0;k<3;k++){
    if(k===zone) block(k+.015,.01,.97,1.98,1,1,'#9fd6a9','#32a271','#45956d')
    for(let j=0;j<4;j++){
      const x=k+.07+j*.225
      block(x,.1,.17,1.8,9,9,'#544638','#a67c50','#92653e')
      path([[x+.08,.1,10],[x+.08,1.9,10]],null,'#243c35',2)
      for(let r=13;r>=0;r--){
        for(let c=0;c<2;c++){
          const [px,py]=project([x+.045+c*.08,.16+r*.128,11])
          const size=5+random()*3
          ctx.fillStyle='#1b5238'
          ctx.beginPath()
          ctx.ellipse(px,py,size+1,size*.73,0,0,7)
          ctx.fill()
          for(let l=0;l<9;l++){
            const angle=l*2.4+random()*.4
            ctx.fillStyle='hsl('+(90+random()*36)+' 49% '+(25+3*l+random()*10)+'%)'
            ctx.beginPath()
            ctx.ellipse(px+Math.cos(angle)*size*.55,py-3+Math.sin(angle)*size*.5,
                        size*.72,size*.36,angle,0,7)
            ctx.fill()
          }
        }
      }
    }
    if(k===zone){
      const start=k+.046+selectedBed*.225
      path([[start,.06,17],[start+.22,.06,17],[start+.22,1.94,17],[start,1.94,17],[start,.06,17]],
           '#cbff6244','#eaff96',2.8)
    }
    block(k+.45,.02,.09,.08,35,35,'white','#e7ede6','#a9bcba')
    block(k+.46,.017,.067,.01,31,8,'#315458','#34524c','#617d77')
    if(k===zone && actions[2]) path([[k+.1,1,62],[k+.9,1,62]],null,'#fff6a3',6)
  }
  for(let x=0;x<3;x+=.5){
    const shade=actions[3] && Math.floor(x)===zone
    path([[x,1,104],[x,2,65],[x+.5,2,65],[x+.5,1,104]],shade?'#417969aa':'#bde4e034')
    path([[x,0,65],[x,1,104],[x+.5,1,104],[x+.5,0,65]],shade?'#50877899':'#efffff19')
  }
  for(let x=0;x<=3;x+=.5) rail(frame(x).slice(0,4))
  rail([[3,2],[3,2,65]])
  for(const [y,z] of [[0,65],[1,104],[2,65],[0,5]]) rail([[0,y,z],[3,y,z]])
  path(frame(3),'#acddd433')
  for(let i=0;i<2;i++){
    const [x,y]=project([3,.62+i*.8,42])
    ctx.save()
    ctx.translate(x,y)
    ctx.transform(.94,-.41,0,1,0,0)
    ctx.fillStyle='#f5f9f5'
    ctx.fillRect(-19,-19,38,38)
    ctx.beginPath()
    ctx.arc(0,0,16,0,7)
    ctx.fillStyle=actions[0]?'#087b56':'#37534d'
    ctx.fill()
    ctx.fillStyle='#b8c9c4'
    for(let j=0;j<5;j++){
      ctx.rotate(Math.PI*.4)
      ctx.beginPath()
      ctx.ellipse(8,0,7,3,.45,0,7)
      ctx.fill()
    }
    ctx.restore()
  }
}
