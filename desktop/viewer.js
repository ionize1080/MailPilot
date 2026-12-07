const $ = (id) => document.getElementById(id)
const officeDir = './node_modules/@silurus/ooxml/dist/'
const legacyDir = './node_modules/@silurus/ooxml-legacy-office/dist/'
let active
function pageInfo(index, total, unit = '页') {
  $('page-label').textContent = `第 ${index + 1} / ${total} ${unit}`
  $('prev-page').disabled = !index
  $('next-page').disabled = index + 1 >= total
}
function actions(model) {
  const view = active
  for (const [id, fn] of Object.entries(model)) {
    $(id).hidden = !fn
    $(id).onclick = fn
      ? () =>
          Promise.resolve()
            .then(fn)
            .catch((e) => showError(view, e))
      : null
  }
}
function showError(view, error) {
  if (!view || active !== view || view.signal.aborted) return
  const msg =
    error.code === 'unsupported-content'
      ? '这份旧版文档含有预览器暂不支持的内容。'
      : error.name === 'PasswordException'
      ? '这份文档受密码保护。'
      : '无法预览这份文件。'
  $('viewer-state').textContent = msg + '可下载后用原应用打开。'
  $('viewer-state').title = error.message
  $('viewer-state').hidden = false
  $('surface').dataset.state = 'error'
  console.warn('Preview:', error.message)
}
function mount(tag, cls) {
  const node = document.createElement(tag)
  node.className = cls
  $('surface').replaceChildren(node)
  return node
}
async function bytes(v, range) {
  const response = await fetch(v.url, { signal: v.signal, headers: range ? { Range: range } : {} })
  if (!response.ok) throw Error('无法读取文件')
  return response
}
async function office(v) {
  const isSheet = v.kind === 'sheet',
    isWord = v.kind === 'word',
    fmt = isSheet ? 'xlsx' : isWord ? 'docx' : 'pptx'
  const legacy = ['doc', 'xls', 'ppt'].includes(v.renderExt || v.ext)
  const [lib, addOn, data, pages] = await Promise.all([
    import(officeDir + fmt + '.mjs'),
    legacy ? import(legacyDir + v.ext + '.mjs') : {},
    bytes(v).then((r) => r.arrayBuffer()),
    isWord ? import('./document-view.mjs') : null,
  ])
  v.signal.throwIfAborted()
  const page = (i, n) => {
    if (v === active && n) pageInfo(i, n, isSheet ? '张工作表' : isWord ? '页' : '张幻灯片')
  }
  const opts = {
    mode: 'worker',
    fonts: [],
    progressiveLayout: true,
    enableHyperlinks: false,
    enableMediaPlayback: false,
    showZoomSlider: false,
    enableTextSelection: true,
    width: Math.max(260, $('surface').clientWidth - 36),
    onPageChange: page,
    onSlideChange: page,
    onSheetChange: page,
    onError: (e) => showError(v, e),
  }
  if (legacy) {
    const key = isWord ? 'legacyDoc' : isSheet ? 'legacyXls' : 'legacyPpt'
    // The legacy reader accepts blob URLs for locally bundled parser assets.
    const urls = await Promise.all(
      ['legacy-' + v.ext + '-source-module.mjs', 'legacy_' + v.ext + '_direct_bg.wasm'].map(async (name) => {
        const response = await fetch(legacyDir + name, { signal: v.signal })
        if (!response.ok) throw Error('缺少文档预览组件')
        const blob = await response.blob()
        v.signal.throwIfAborted()
        const url = URL.createObjectURL(blob)
        v.signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
        return url
      })
    )
    const factory = isWord ? addOn.createLegacyDoc : isSheet ? addOn.createLegacyXls : addOn.createLegacyPpt
    opts[key] = factory({ moduleUrl: urls[0], wasmUrl: urls[1] })
  }
  if (isWord) {
    try {
      await pages.openWord(v, lib, data, opts)
    } catch (e) {
      if (!legacy || e.code !== 'unsupported-content') throw e
      v.signal.throwIfAborted()
      await legacyContent(v)
    }
    return
  }
  const box = mount('div', isSheet ? 'sheet-mount' : 'canvas-mount')
  const canvas = document.createElement('canvas')
  if (!isSheet) box.append(canvas)
  const delimited = ['csv', 'tsv'].includes(v.ext)
  if (delimited) box.append(canvas)
  const viewer = delimited
    ? new lib.XlsxSheetViewer(canvas, opts)
    : isSheet
    ? new lib.XlsxViewer(box, opts)
    : new lib.PptxViewer(canvas, opts)
  v.cleanup = () => viewer.destroy()
  try {
    await viewer.load(data, delimited ? { format: v.ext, sheetName: '数据' } : undefined)
  } catch (e) {
    if (!legacy || e.code !== 'unsupported-content') throw e
    v.signal.throwIfAborted()
    viewer.destroy()
    v.cleanup = null
    await legacyContent(v)
    return
  }
  v.signal.throwIfAborted()
  const previous = () => (isSheet ? viewer.prevSheet() : viewer.prevSlide())
  const next = () => (isSheet ? viewer.nextSheet() : viewer.nextSlide())
  actions({
    'prev-page': isSheet ? null : previous,
    'next-page': isSheet ? null : next,
    rotate: null,
    less: () => viewer.zoomOut(),
    plus: () => viewer.zoomIn(),
    fit: () => (isSheet ? viewer.setScale(1) : viewer.fitPage()),
  })
  if (isSheet) page(viewer.sheetIndex, viewer.sheetCount)
  else page(viewer.slideIndex, viewer.slideCount)
}
async function legacyContent(v) {
  const parser = new Worker('./legacy-preview.mjs', { type: 'module' })
  v.cleanup = () => parser.terminate()
  const [data] = await Promise.all([
    bytes(v).then((r) => r.arrayBuffer()),
    import('./node_modules/dompurify/dist/purify.min.js'),
  ])
  v.signal.throwIfAborted()
  const contents = await new Promise((resolve, reject) => {
    parser.onmessage = (e) => (e.data.error ? reject(Error(e.data.error)) : resolve(e.data))
    parser.onerror = (e) => reject(Error(e.message))
    v.signal.addEventListener('abort', () => reject(v.signal.reason), { once: true })
    parser.postMessage({ format: v.ext, bytes: data }, [data])
  })
  parser.terminate()
  v.signal.throwIfAborted()
  $('surface').dataset.kind = 'text'
  const node = mount(contents.text ? 'pre' : 'article', 'document-text')
  if (contents.text) node.textContent = contents.text
  else node.innerHTML = cleanDocument(contents.html)
  textControls(node, contents.partial ? '内容预览 · 已截取前 512 K 字符' : '内容预览')
}
function cleanDocument(html) {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'p',
      'ul',
      'ol',
      'li',
      'b',
      'strong',
      'em',
      'i',
      'del',
      'pre',
      'code',
      'blockquote',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'hr',
      'br',
      'a',
    ],
    ALLOWED_ATTR: [],
  })
}
async function raster(v) {
  const mime = { jpg: 'jpeg', ico: 'x-icon' }[v.ext] || v.ext
  const blob = await (await bytes(v)).blob()
  v.signal.throwIfAborted()
  const url = URL.createObjectURL(blob.slice(0, blob.size, 'image/' + mime))
  v.cleanup = () => URL.revokeObjectURL(url)
  const frame = mount('div', 'image-frame')
  const image = document.createElement('img')
  image.className = 'image-preview'
  image.alt = '图片附件'
  image.src = url
  frame.append(image)
  await image.decode()
  v.signal.throwIfAborted()
  let zoom = 1,
    angle = 0
  function size() {
    const area = $('surface')
    const swapped = angle % 180 !== 0
    const natW = swapped ? image.naturalHeight : image.naturalWidth
    const natH = swapped ? image.naturalWidth : image.naturalHeight
    const factor = Math.min(1, (area.clientWidth - 32) / natW, (area.clientHeight - 32) / natH)
    const displayW = Math.max(1, Math.round(image.naturalWidth * factor * zoom))
    const displayH = Math.max(1, Math.round(image.naturalHeight * factor * zoom))
    image.style.width = displayW + 'px'
    image.style.height = displayH + 'px'
    image.style.transform = angle ? `rotate(${angle}deg)` : ''
    frame.style.width = (swapped ? displayH : displayW) + 'px'
    frame.style.height = (swapped ? displayW : displayH) + 'px'
    $('page-label').textContent =
      `${image.naturalWidth} × ${image.naturalHeight} · ${Math.round(factor * zoom * 100)}%` +
      (angle ? ` · ${angle}°` : '')
  }
  actions({
    'prev-page': null,
    'next-page': null,
    rotate: () => {
      angle = (angle + 90) % 360
      size()
    },
    less: () => {
      zoom = Math.max(0.25, zoom / 1.25)
      size()
    },
    plus: () => {
      zoom = Math.min(8, zoom * 1.25)
      size()
    },
    fit: () => {
      zoom = 1
      angle = 0
      size()
    },
  })
  image.ondblclick = () => {
    zoom = zoom === 1 ? image.naturalWidth / image.width : 1
    size()
  }
  v.resize = size
  size()
}
async function textPreview(v) {
  const limit = 512 * 1024
  const response = await bytes(v, v.size === 0 ? undefined : 'bytes=0-' + (limit - 1))
  const buf = new Uint8Array(await response.arrayBuffer())
  v.signal.throwIfAborted()
  let text
  if (buf[0] === 255 && buf[1] === 254) text = new TextDecoder('utf-16le').decode(buf)
  else if (buf[0] === 254 && buf[1] === 255) text = new TextDecoder('utf-16be').decode(buf)
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf, { stream: buf.length === limit })
    } catch {
      text = new TextDecoder('gb18030').decode(buf)
    }
  }
  const markdown = v.kind === 'markdown'
  const node = mount(markdown ? 'article' : 'pre', 'document-text')
  if (markdown) {
    const [{ marked }] = await Promise.all([
      import('./node_modules/marked/lib/marked.esm.js'),
      import('./node_modules/dompurify/dist/purify.min.js'),
    ])
    v.signal.throwIfAborted()
    node.innerHTML = cleanDocument(marked.parse(text))
  } else node.textContent = text
  const total = Number(response.headers.get('Content-Range')?.split('/')[1] || buf.length)
  textControls(node, total > buf.length ? '预览前 512 KiB' : markdown ? 'Markdown' : '纯文本')
}
function textControls(node, label) {
  $('page-label').textContent = label
  let scale = 1
  const font = (delta) => {
    scale = delta ? Math.max(0.7, Math.min(2, scale + delta)) : 1
    node.style.fontSize = scale + 'rem'
  }
  actions({
    'prev-page': null,
    'next-page': null,
    rotate: null,
    less: () => font(-0.1),
    plus: () => font(0.1),
    fit: () => font(0),
  })
}
function clear() {
  active?.abort.abort()
  active?.cleanup?.()
  active = null
  clearTimeout(resizeTimer)
  $('surface').replaceChildren()
  delete $('surface').dataset.paged
  delete $('viewer-bar').dataset.paged
  $('outline-pane').hidden = true
  $('outline-items').replaceChildren()
  $('page-total').textContent = ''
  $('page-number').value = ''
  $('outline-status').textContent = ''
  $('outline-toggle').setAttribute('aria-expanded', 'false')
  for (const id of ['page-mode', 'zoom-mode', 'page-number']) {
    const control = $(id)
    control.onchange = control.onfocus = control.onblur = control.onkeydown = null
  }
  $('outline-close').onclick = null
  $('surface').dataset.state = 'empty'
  $('rotate').hidden = true
  $('viewer-bar').hidden = true
  for (const b of $('viewer-bar').querySelectorAll('button')) b.onclick = null
}
async function open(data) {
  clear()
  const abort = new AbortController()
  const v = (active = { ...data, abort, signal: abort.signal })
  v.fail = error => showError(v, error)
  document.documentElement.dataset.theme = v.theme
  $('surface').replaceChildren()
  $('surface').dataset.kind = v.kind
  $('surface').dataset.format = v.ext
  $('surface').dataset.state = 'loading'
  $('viewer-state').hidden = false
  $('viewer-state').textContent = '正在渲染…'
  $('viewer-bar').hidden = true
  try {
    if (v.kind === 'image') await raster(v)
    else if (v.kind === 'pdf') await (await import('./document-view.mjs')).openPDF(v)
    else if (['word', 'sheet', 'slides'].includes(v.kind)) await office(v)
    else await textPreview(v)
    if (v !== active) return
    $('viewer-state').hidden = true
    $('viewer-bar').hidden = false
    $('surface').dataset.state = 'ready'
  } catch (e) {
    showError(v, e)
  }
}
let resizeTimer
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    const view = active
    if (view?.resize) Promise.resolve(view.resize()).catch((e) => showError(view, e))
  }, 90)
})
window.addEventListener('message', (e) => {
  if (e.source !== parent) return
  if (e.data?.type === 'prepare') {
    clear()
    const format = { word: 'docx', slides: 'pptx', sheet: 'xlsx' }[e.data.kind]
    if (format) import(officeDir + format + '.mjs').catch(() => {})
    if (e.data.kind === 'pdf') import('./node_modules/pdfjs-dist/build/pdf.min.mjs').catch(() => {})
    if (e.data.kind === 'pdf' || e.data.kind === 'word') import('./document-view.mjs').catch(() => {})
  }
  if (e.data?.type === 'clear') clear()
  if (e.data?.type === 'open' && e.data.url?.startsWith(location.origin + '/file/')) open(e.data)
})
$('surface').addEventListener('wheel', (e) => {
  if (!e.ctrlKey || !e.deltaY || $('surface').dataset.paged || !active) return
  e.preventDefault()
  $(e.deltaY < 0 ? 'plus' : 'less').click()
}, { passive: false })
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') parent.postMessage({ type: 'close' }, '*')
  if (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault()
    parent.postMessage({ type: 'step', delta: e.key === 'ArrowRight' ? 1 : -1 }, '*')
    return
  }
  if (!active || $('viewer-bar').hidden) return
  if (e.ctrlKey && !e.altKey && !e.metaKey) {
    if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      $('plus').click()
    } else if (e.key === '-') {
      e.preventDefault()
      $('less').click()
    } else if (e.key === '0') {
      e.preventDefault()
      if ($('surface').dataset.paged) {
        $('zoom-mode').value = 'width'
        $('zoom-mode').dispatchEvent(new Event('change'))
      } else {
        $('fit').click()
      }
    }
  } else if (
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    e.key.toLowerCase() === 'r' &&
    !$('rotate').hidden &&
    !e.target.closest?.('input, select, textarea')
  ) {
    e.preventDefault()
    $('rotate').click()
  }
})
parent.postMessage({ type: 'ready' }, '*')
