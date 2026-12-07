import { PageView } from './page-view.mjs'

const $ = (id) => document.getElementById(id)
const cssPerPoint = 96 / 72
const pdfDir = './node_modules/pdfjs-dist/'

export async function openPDF(v) {
  const lib = await import(pdfDir + 'build/pdf.min.mjs')
  v.signal.throwIfAborted()
  lib.GlobalWorkerOptions.workerSrc = new URL(pdfDir + 'build/pdf.worker.min.mjs', location.href).href
  const task = lib.getDocument({
    url: v.url, cMapUrl: pdfDir + 'cmaps/', cMapPacked: true, standardFontDataUrl: pdfDir + 'standard_fonts/',
    wasmUrl: pdfDir + 'wasm/', iccUrl: pdfDir + 'iccs/', isEvalSupported: false, enableXfa: false,
    useSystemFonts: true, disableAutoFetch: true, disableStream: true,
  })
  v.cleanup = () => task.destroy().catch(() => {})
  const doc = await task.promise
  const pages = new Map()
  async function pageAt(index) {
    v.signal.throwIfAborted()
    if (!pages.has(index)) pages.set(index, doc.getPage(index + 1))
    return pages.get(index)
  }
  async function measure(index) {
    const page = await pageAt(index)
    const { width, height } = page.getViewport({ scale: cssPerPoint })
    return { width, height }
  }
  const source = {
    count: doc.numPages, firstSize: await measure(0), measure,
    release(index) {
      pages.get(index)?.then(page => { if (!pages.has(index)) page.cleanup() }, () => {})
      pages.delete(index)
    },
    async paint(index, width, height, dpr, signal) {
      const page = await pageAt(index)
      signal.throwIfAborted()
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(width * dpr)
      canvas.height = Math.ceil(height * dpr)
      const job = page.render({ canvas, viewport, transform: [dpr, 0, 0, dpr, 0, 0] })
      const cancel = () => job.cancel()
      signal.addEventListener('abort', cancel, { once: true })
      try { await job.promise } finally { signal.removeEventListener('abort', cancel) }
      return [canvas]
    },
    outline: () => doc.getOutline(),
    async destination(item) {
      const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest
      if (!Array.isArray(dest)) return
      const index = Number.isInteger(dest[0]) ? dest[0] : await doc.getPageIndex(dest[0])
      if (index < 0 || index >= doc.numPages) return
      const page = await doc.getPage(index + 1)
      const vp = page.getViewport({ scale: 1 })
      const kind = dest[1]?.name
      let x = page.view[0], y = page.view[3]
      if (kind === 'XYZ' || kind === 'FitR') {
        x = dest[2] ?? x
        y = (kind === 'XYZ' ? dest[3] : dest[5]) ?? y
      } else if (kind === 'FitH' || kind === 'FitBH') y = dest[2] ?? y
      else if (kind === 'FitV' || kind === 'FitBV') x = dest[2] ?? x
      return { page: index, y: Math.max(0, Math.min(1, vp.convertToViewportPoint(x, y)[1] / vp.height)) }
    },
  }
  await display(v, source)
}

export async function openWord(v, lib, data, opts) {
  let view, refreshFrame
  function refresh(final) {
    if (v.signal.aborted || !view) return
    cancelAnimationFrame(refreshFrame)
    refreshFrame = requestAnimationFrame(() => { if (!v.signal.aborted) view.refresh(final) })
  }
  const doc = await lib.DocxDocument.loadForPreview(data, {
    ...opts, onLayoutPartial: () => refresh(false),
  }, v.signal)
  if (v.signal.aborted) { doc.destroy(); v.signal.throwIfAborted() }
  v.cleanup = () => { cancelAnimationFrame(refreshFrame); doc.destroy() }
  const size = (i) => {
    const { widthPt, heightPt } = doc.pageSize(i)
    return { width: widthPt * cssPerPoint, height: heightPt * cssPerPoint }
  }
  const source = {
    get count() { return doc.pageCount },
    get pending() { return !doc.layoutComplete },
    firstSize: size(0), size,
    outline: () => doc.mailPilotOutline(),
    async paint(index, width, height, dpr, signal) {
      const runs = []
      const bitmap = await doc.renderPageToBitmap(index, { width, dpr, onTextRun: run => runs.push(run) })
      const canvas = document.createElement('canvas')
      try {
        signal.throwIfAborted()
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap)
      } finally { bitmap.close() }
      const layer = document.createElement('div')
      layer.className = 'page-text'
      lib.buildDocxTextLayer(layer, runs, width, height, undefined, undefined, index)
      return [canvas, layer]
    },
  }
  const ready = display(v, source, (controller) => { view = controller })
  if (!doc.layoutComplete) doc.waitUntilLayoutComplete().then(() => refresh(true), e => v.fail(e))
  await ready
}

function bindOutline(v, source, view) {
  const pane = $('outline-pane'), toggle = $('outline-toggle'), tree = $('outline-items')
  let loaded = false, navigation = 0
  function nodes(items) {
    const fragment = document.createDocumentFragment()
    for (const item of items) {
      const children = item.items || item.children
      const reachable = item.dest != null || Number.isInteger(item.page)
      if (!reachable && !children?.length) continue
      const row = document.createElement('div')
      row.className = 'outline-row'
      const button = document.createElement('button')
      button.className = 'outline-link'
      button.textContent = item.title || '未命名书签'
      button.title = button.textContent
      if (reachable) button.onclick = async () => {
        const request = ++navigation
        try {
          const target = source.destination ? await source.destination(item) : item
          if (request !== navigation || v.signal.aborted) return
          if (!target) throw Error()
          view.go(target.page, target.y)
          tree.querySelector('[aria-current]')?.removeAttribute('aria-current')
          button.setAttribute('aria-current', 'location')
          $('outline-status').textContent = ''
          if (matchMedia('(max-width: 540px)').matches) setOpen(false)
        } catch { if (!v.signal.aborted) $('outline-status').textContent = '无法定位这个书签。' }
      }
      if (children?.length) {
        const branch = document.createElement('div'), expand = document.createElement('button')
        branch.className = 'outline-branch'
        const group = !reachable
        const expandBranch = (open) => {
          if (open && !branch.hasChildNodes()) branch.append(nodes(children))
          branch.hidden = !open
          expand.setAttribute('aria-expanded', String(open))
          expand.textContent = open ? '▾' : '▸'
        }
        expand.className = 'outline-expand'
        expand.setAttribute('aria-label', '展开或收起 ' + button.textContent)
        expand.onclick = () => expandBranch(branch.hidden)
        if (group) button.onclick = expand.onclick
        expandBranch(group)
        row.append(expand, button)
        fragment.append(row, branch)
      } else {
        row.append(button)
        fragment.append(row)
      }
    }
    return fragment
  }
  async function setOpen(open) {
    pane.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (!open) { toggle.focus(); return }
    $('outline-close').focus()
    if (loaded) return
    loaded = true
    $('outline-status').textContent = '正在读取书签…'
    try {
      const items = await source.outline()
      if (v.signal.aborted) return
      tree.replaceChildren(nodes(items || []))
      $('outline-status').textContent = tree.hasChildNodes() ? '' : '这份文档没有书签或标题。'
    } catch {
      if (!v.signal.aborted) { loaded = false; $('outline-status').textContent = '书签读取失败，可收起后重试。' }
    }
  }
  toggle.onclick = () => setOpen(pane.hidden)
  $('outline-close').onclick = () => setOpen(false)
}

async function display(v, source, created) {
  v.signal.throwIfAborted()
  if (!(source.count > 0) || !(source.firstSize.width > 0 && source.firstSize.height > 0)) throw Error('文档没有可显示的页面')
  const mode = $('page-mode'), zoom = $('zoom-mode'), input = $('page-number')
  $('surface').dataset.paged = 'true'
  $('viewer-bar').dataset.paged = 'true'
  mode.value = 'continuous'
  for (const id of ['prev-page', 'next-page', 'less', 'plus']) $(id).hidden = false
  let last
  const view = new PageView($('surface'), source, v.signal, (index, count, row, setting) => {
    const percent = Math.round(row.scale * 100) + '%'
    const key = [index, count, row.first, row.last, percent, setting, source.pending].join('/')
    if (last === key) return
    last = key
    if (document.activeElement !== input) input.value = index + 1
    input.max = count
    $('page-total').textContent = '/ ' + count + (source.pending ? '…' : '')
    $('prev-page').disabled = row.first === 0
    $('next-page').disabled = row.last + 1 >= count
    $('zoom-percent').textContent = percent
    zoom.value = typeof setting === 'number' ? (setting === 1 ? '1' : 'custom') : setting
  })
  created?.(view)
  input.value = '1'
  input.onfocus = () => input.select()
  input.onchange = () => {
    if (/^\d+$/.test(input.value)) view.go(Number(input.value) - 1)
    input.value = view.current + 1
  }
  input.onblur = () => { input.value = view.current + 1 }
  input.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); input.onchange(); $('surface').focus() }
  }
  $('prev-page').onclick = () => view.step(-1)
  $('next-page').onclick = () => view.step(1)
  $('less').onclick = () => view.magnify(1 / 1.2)
  $('plus').onclick = () => view.magnify(1.2)
  mode.onchange = () => view.setMode(mode.value)
  zoom.onchange = () => view.setZoom(zoom.value === '1' ? 1 : zoom.value)
  bindOutline(v, source, view)
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'g') {
      e.preventDefault(); input.focus(); input.select(); return
    }
    if (e.target.closest?.('input, select, button, aside') || e.altKey || e.metaKey) return
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault(); view.go(e.key === 'Home' ? 0 : source.count - 1)
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault(); view.step(e.key === 'PageUp' ? -1 : 1)
    }
  }, { signal: v.signal })
  await view.ready
}
