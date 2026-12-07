'use strict'
const assert = require('node:assert/strict')

module.exports = async function documentPreview(win, frame, ext, until, capture, phase) {
  const run = code => frame.executeJavaScript(code)
  const isPDF = ext === 'pdf', count = isPDF ? 240 : 120
  const get = id => 'document.getElementById(' + JSON.stringify(id) + ')'
  const click = id => run(get(id) + '.click()')
  const change = (id, value) => run(`Object.assign(${get(id)},{value:${JSON.stringify(value)}}).dispatchEvent(new Event('change'))`)
  const at = async page => {
    try { await until(() => run(`Number(${get('page-number')}.value)===${page} && !!document.querySelector('[data-page="${page}"] canvas')`), ext+' page '+page) }
    catch (error) { throw Error(error.message+' '+await run(`JSON.stringify({page:${get('page-number')}.value,outline:${get('outline-status')}.textContent,painted:[...document.querySelectorAll('.preview-page')].map(p=>[p.dataset.page,!!p.querySelector('canvas')])})`)) }
  }
  const inspect = () => run(`(() => {
    const canvases = [...document.querySelectorAll('.preview-page canvas')]
    return { count: canvases.length, pixels: canvases.reduce((n,c) => n+c.width*c.height,0),
             slots: document.querySelectorAll('.preview-page').length }
  })()`)
  await until(() => run(`${get('page-total')}.textContent.trim()==='/ ${count}'`), ext+' layout count')
  await at(1)
  assert(await run(get('outline-pane')+'.hidden'))
  assert.equal(await run(get('outline-items')+'.childElementCount'), 0)
  if (!isPDF) {
    assert.match(await run("document.querySelector('.page-text').textContent"), /验收数量/)
    assert(await run("!![...document.querySelectorAll('.page-text span')].find(s=>s.textContent.includes('验收数量') && /bold|700/.test(s.style.font))"))
  }
  async function wheel(dy, ctrl) {
    const point = await run(`(() => {const r=${get('surface')}.getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2]})()`)
    const origin = await win.webContents.executeJavaScript("(()=>{const r=document.querySelector('.attachment-viewer').getBoundingClientRect();return [r.x,r.y]})()")
    const debuggerAPI = win.webContents.debugger
    if (!debuggerAPI.isAttached()) debuggerAPI.attach('1.3')
    await debuggerAPI.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel', x:origin[0]+point[0],
      y:origin[1]+point[1], deltaX:0, deltaY:dy, modifiers: ctrl ? 2 : 0})
  }
  await wheel(1180, false)
  await until(() => run(get('surface')+'.scrollTop>100'), ext+' native wheel')
  await change('page-number','22')
  await at(22)
  const pointerPosition = () => run(`(() => {
    const area=${get('surface')}.getBoundingClientRect(), page=document.querySelector('[data-page="22"]').getBoundingClientRect()
    return [(area.x+area.width/2-page.x)/page.width,(area.y+area.height/2-page.y)/page.height]
  })()`)
  const anchor = await pointerPosition()
  const before = await run('parseInt('+get('zoom-percent')+'.textContent)')
  await wheel(-100, true)
  await until(() => run('parseInt('+get('zoom-percent')+'.textContent)>'+before), ext+' ctrl-wheel zoom')
  assert.equal(await run(get('page-number')+'.value'), '22')
  const scaled = await pointerPosition()
  assert(scaled.every((v,i)=>Math.abs(v-anchor[i])<.025), ext+' pointer anchor '+JSON.stringify([anchor,scaled]))
  await change('page-mode','spread')
  await until(() => run("Math.abs(document.querySelector('[data-page=\"21\"]').offsetTop-document.querySelector('[data-page=\"22\"]').offsetTop)<1"), 'facing pages')
  await change('zoom-mode','page')
  await click('outline-toggle')
  await until(() => run(get('outline-items')+'.childElementCount>0'), ext+' outline '+await run(get('outline-status')+'.textContent'))
  if (isPDF) await run("document.querySelector('.outline-expand').click()")
  else assert.match(await run(get('outline-items')+'.textContent'), /交付说明 001/)
  const label = isPDF ? 'Final receipt' : 'DeliveryEnd'
  const start = performance.now()
  await run(`[...document.querySelectorAll('.outline-link')].find(b=>b.textContent===${JSON.stringify(label)}).click()`)
  await at(count)
  const jumpMs = Math.round(performance.now()-start)
  if (!isPDF) assert.match(await run(`document.querySelector('[data-page="${count}"] .page-text').textContent`), /交付说明 120/)
  if (ext === 'docx') await capture(win,'word-bookmarks')
  if (isPDF) {
    await win.webContents.executeJavaScript("document.querySelector('.preview-dialog').style.width='360px'")
    const theme = await run("document.documentElement.dataset.theme")
    const appTheme = await win.webContents.executeJavaScript("document.documentElement.dataset.theme")
    await win.webContents.executeJavaScript("document.documentElement.dataset.theme='dark'")
    await run("document.documentElement.dataset.theme='dark'")
    await until(()=>run("innerWidth<365 && document.getElementById('surface').clientWidth>300"),'narrow reading area')
    assert(await win.webContents.executeJavaScript("(()=>{const box=document.querySelector('.preview-dialog').getBoundingClientRect();return [...document.querySelectorAll('.preview-tools button')].every(b=>b.getBoundingClientRect().right<=box.right)})()"))
    assert(await run("document.getElementById('plus').getBoundingClientRect().right<=innerWidth"))
    await capture(win,'pdf-narrow-dark')
    await run("document.querySelector('[aria-current=location]').click()")
    await until(()=>run("document.getElementById('outline-pane').hidden"),'narrow bookmark selection')
    await run(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`)
    await win.webContents.executeJavaScript(`document.documentElement.dataset.theme=${JSON.stringify(appTheme)}`)
    await win.webContents.executeJavaScript("document.querySelector('.preview-dialog').style.width=''")
  }
  await click('outline-close')
  await change('page-mode','cover')
  await change('page-number','1')
  await at(1)
  assert(await run("document.querySelector('[data-page=\"1\"]').offsetLeft > document.getElementById('surface').clientWidth*.45"))
  await change('page-mode','paged')
  await click('next-page')
  await at(2)
  assert.equal((await inspect()).slots, 1)
  await change('page-mode','spread')
  await change('zoom-mode','width')
  await run("document.getElementById('surface').dispatchEvent(new KeyboardEvent('keydown',{key:'g',ctrlKey:true,bubbles:true}))")
  assert(await run("document.activeElement.id==='page-number'"))
  await run("(()=>{const jump=document.activeElement;jump.value='17';jump.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()")
  await at(17)
  if (isPDF) {
    for (let i=0;i<12;i++) await wheel(-160,true)
    await until(()=>run("document.getElementById('zoom-percent').textContent==='500%'"), 'rapid zoom maximum')
    await until(()=>run("(()=>{const c=document.querySelector('[data-page=\"17\"] canvas');return c && c.width*c.height>3900000 && c.width*c.height<4010000})()"), 'bounded high-resolution raster')
    await change('zoom-mode','width')
  }
  // Sweep the actual scroller one animation frame at a time, including distant
  // jumps. Sample live backing stores, DOM size and frame times along the way.
  phase(ext+' animation-frame scroll sweep')
  const metrics = await run(`(async () => {
    const surface=${get('surface')}, gaps=[]
    let nodes=0, canvases=0, pixels=0, last
    for(let i=0; i<90; i++) {
      surface.scrollTop=(surface.scrollHeight-surface.clientHeight)*i/89
      const now=await new Promise(requestAnimationFrame)
      if(last) gaps.push(now-last)
      last=now
      const c=[...surface.querySelectorAll('canvas')]
      nodes=Math.max(nodes,surface.querySelectorAll('.preview-page').length)
      canvases=Math.max(canvases,c.length)
      pixels=Math.max(pixels,c.reduce((n,c)=>n+c.width*c.height,0))
    }
    gaps.sort((a,b)=>a-b)
    return {slots:nodes, canvases, pixels, frameP95:Math.round(gaps[Math.floor(gaps.length*.95)]), worstFrame:Math.round(gaps.at(-1))}
  })()`)
  assert(metrics.slots <= 14, JSON.stringify(metrics))
  assert(metrics.pixels <= 24000000, JSON.stringify(metrics))
  await change('page-number',String(count))
  await at(count)
  return {ext, jumpMs, ...metrics}
}
