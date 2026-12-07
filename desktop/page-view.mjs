// Geometry is independent of mounted pages. Scroll only looks up two rows and
// reconciles the visible range. PDF sizes are refined as pages are first visited.
const gap = 14
const clamp = (n, low, high) => Math.max(low, Math.min(high, n))
const validSize = (s) => s && s.width > 0 && s.height > 0 && Number.isFinite(s.width + s.height)

export class PageView {
  constructor(surface, source, signal, changed) {
    Object.assign(this, { surface, source, signal, changed, mode: 'continuous', zoom: 'width', current: 0 })
    this.slots = new Map()
    this.sizes = new Map()
    this.rows = []
    this.running = 0
    this.generation = 0
    this.sheet = document.createElement('div')
    this.sheet.className = 'page-strip'
    surface.replaceChildren(this.sheet)
    surface.scrollTop = surface.scrollLeft = 0
    this.ready = new Promise((resolve, reject) => {
      this.firstPaint = resolve
      this.firstError = reject
    })
    surface.addEventListener('scroll', () => this.schedule(), { passive: true, signal })
    surface.addEventListener('wheel', (e) => {
      if (!e.ctrlKey || !e.deltaY) return
      e.preventDefault()
      const bounds = surface.getBoundingClientRect()
      const x = e.clientX - bounds.left, y = e.clientY - bounds.top
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? surface.clientHeight : 1)
      const factor = Math.exp(-clamp(pixels, -160, 160) * 0.0018)
      this.magnify(factor, x, y)
    }, { passive: false, signal })
    this.observer = new ResizeObserver(() => {
      if (this.width !== surface.clientWidth || this.height !== surface.clientHeight) this.reflow()
    })
    this.observer.observe(surface)
    signal.addEventListener('abort', () => {
      this.observer.disconnect()
      clearTimeout(this.settle)
      clearTimeout(this.prefetch)
      cancelAnimationFrame(this.frame)
      for (const [index, slot] of this.slots) this.remove(index, slot)
      this.firstError(signal.reason)
    }, { once: true })
    this.reflow()
  }
  get spread() { return this.mode === 'spread' || this.mode === 'cover' }
  rowOf(index) {
    if (this.mode === 'paged') return 0
    return this.spread ? Math.floor((index + (this.mode === 'cover' ? 1 : 0)) / 2) : index
  }
  rowAt(y) {
    let lo = 0, hi = this.rows.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (this.rows[mid].top <= y) lo = mid
      else hi = mid - 1
    }
    return this.rows[lo]
  }
  size(index) {
    const cached = this.sizes.get(index)
    if (cached) return cached
    const size = this.source.size?.(index)
    if (size) this.sizes.set(index, size)
    return size || this.source.firstSize
  }
  build() {
    const { surface, source } = this
    this.width = surface.clientWidth
    this.height = surface.clientHeight
    const count = source.count
    this.current = clamp(this.current, 0, count - 1)
    const rows = []
    let top = gap, widest = this.width
    for (let i = this.mode === 'paged' ? this.current : 0; i < count;) {
      const cover = this.mode === 'cover' && i === 0
      const last = this.spread && !cover && i + 1 < count ? i + 1 : i
      const a = this.size(i), b = this.size(last)
      const naturalWidth = a.width + (this.spread ? b.width : 0)
      const naturalHeight = Math.max(a.height, b.height)
      const gutter = this.spread ? gap : 0
      const fit = Math.max(0.01, (this.width - 2 * gap - gutter) / naturalWidth)
      const scale = this.zoom === 'width' ? fit : this.zoom === 'page'
        ? Math.max(0.01, Math.min(fit, (this.height - 2 * gap) / naturalHeight)) : this.zoom
      const width = naturalWidth * scale + gutter
      const height = naturalHeight * scale
      rows.push({ first: i, last, top, width, scale, cover })
      widest = Math.max(widest, width + 2 * gap)
      top += height + gap
      if (this.mode === 'paged') break
      i = last + 1
    }
    this.rows = rows
    this.sheetWidth = widest
    this.sheet.style.width = Math.ceil(widest) + 'px'
    this.sheet.style.height = Math.ceil(top) + 'px'
  }
  rect(index) {
    const row = this.rows[this.rowOf(index)], size = this.size(index)
    let left = (this.sheetWidth - row.width) / 2
    if (row.cover || index !== row.first) left += this.size(row.first).width * row.scale + gap
    return { left, top: row.top, width: size.width * row.scale, height: size.height * row.scale }
  }
  anchor(x = this.width / 2, y = Math.min(64, this.height / 4)) {
    if (!this.rows.length) return null
    const px = this.surface.scrollLeft + x, py = this.surface.scrollTop + y
    const row = this.rowAt(py)
    const index = row.last !== row.first && px >= this.rect(row.last).left - gap / 2 ? row.last : row.first
    const r = this.rect(index)
    return { index, x, y, fx: (px - r.left) / r.width, fy: (py - r.top) / r.height }
  }
  reflow(anchor = this.anchor()) {
    if (this.signal.aborted) return
    const target = this.atDestination() ? this.destination : null
    this.build()
    if (target) { this.go(target.index, target.fraction); return }
    if (anchor) {
      const index = Math.min(anchor.index, this.source.count - 1)
      if (this.mode !== 'paged' || index === this.current) {
        const r = this.rect(index)
        this.surface.scrollTo(r.left + r.width * anchor.fx - anchor.x, r.top + r.height * anchor.fy - anchor.y)
      }
    }
    this.update()
  }
  setMode(mode) {
    const anchor = this.anchor()
    this.mode = mode
    if (anchor) anchor.index = this.current
    this.reflow(anchor)
  }
  setZoom(value, anchor = this.anchor()) {
    this.destination = null
    this.zoom = typeof value === 'number' ? clamp(value, 0.15, 5) : value
    clearTimeout(this.settle)
    this.settle = setTimeout(() => { this.settle = 0; this.schedule() }, 110)
    this.reflow(anchor)
  }
  magnify(factor, x = this.width / 2, y = this.height / 2) {
    const anchor = this.anchor(x, y)
    this.setZoom(this.rows[this.rowOf(anchor.index)].scale * factor, anchor)
  }
  go(index, fraction = 0) {
    if (!Number.isInteger(index)) return
    this.current = clamp(index, 0, this.source.count - 1)
    if (this.mode === 'paged') this.build()
    const r = this.rect(this.current)
    const horizontal = r.left < this.surface.scrollLeft || r.left >= this.surface.scrollLeft + this.width
      ? r.left - gap : this.surface.scrollLeft
    this.surface.scrollTo(horizontal, r.top + r.height * fraction - gap)
    this.destination = { index: this.current, fraction, top: this.surface.scrollTop }
    this.update(false)
  }
  atDestination() {
    return this.destination && Math.abs(this.destination.top - this.surface.scrollTop) < 1
  }
  step(delta) {
    const row = this.rows[this.rowOf(this.current)]
    this.go(delta < 0 ? row.first - 1 : row.last + 1)
  }
  refresh(final) {
    const anchor = this.anchor()
    if (final) this.generation++
    if (this.source.size) this.sizes.clear()
    this.reflow(anchor)
  }
  schedule() {
    if (this.frame || this.signal.aborted) return
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.update() })
  }
  update(track = true) {
    if (this.signal.aborted || !this.rows.length) return
    const top = this.surface.scrollTop, bottom = top + this.height
    const visible = top > 0 && bottom >= this.surface.scrollHeight - 1
      ? this.rows.at(-1) : this.rowAt(top + Math.min(48, this.height / 5))
    if (track && !this.atDestination()) {
      this.destination = null
      if (this.current < visible.first || this.current > visible.last) this.current = visible.first
    }
    const row = this.rows[this.rowOf(this.current)]
    this.changed(this.current, this.source.count, row, this.zoom)
    const start = this.rowOf(this.rowAt(top).first), end = this.rowOf(this.rowAt(bottom).first)
    const targets = []
    const addRow = (row) => {
      if (row) for (let i = row.first; i <= row.last; i++) targets.push(i)
    }
    addRow(visible)
    for (let n = start; n <= end; n++) if (this.rows[n] !== visible) addRow(this.rows[n])
    const onScreen = new Set(targets)
    const range = start + '/' + end + '/' + this.mode
    if (this.range !== range) {
      this.range = range
      clearTimeout(this.prefetch)
      this.prefetch = setTimeout(() => { this.prefetch = 0; this.schedule() }, 130)
    }
    // At high zoom a single page can span several screens. Prefetch another
    // spread only when a scroll of one viewport could bring it into view.
    const next = this.rows[end + 1]
    if (next && next.top - bottom <= this.height) addRow(next)
    if (start && top - this.rows[start].top <= this.height) addRow(this.rows[start - 1])
    if (this.firstPaint && targets.includes(this.current)) {
      targets.splice(targets.indexOf(this.current), 1)
      targets.unshift(this.current)
    }
    const keep = new Set(targets)
    for (const [index, slot] of this.slots) if (!keep.has(index)) this.remove(index, slot)
    for (const index of targets) {
      let slot = this.slots.get(index)
      if (!slot) {
        const node = document.createElement('section')
        node.className = 'preview-page'
        node.dataset.page = index + 1
        node.setAttribute('aria-label', '第 ' + (index + 1) + ' 页')
        this.sheet.append(node)
        slot = { node }
        this.slots.set(index, slot)
      }
      const r = this.rect(index)
      const key = Math.round(r.width * 16) + '/' + this.generation
      if (slot.key !== key) {
        slot.job?.abort()
        slot.key = key
        slot.failed = false
      }
      Object.assign(slot.node.style, {
        left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
      })
    }
    for (const index of targets) {
      if (this.running >= 2 || this.settle) break
      if (this.prefetch && !onScreen.has(index)) continue
      const slot = this.slots.get(index)
      if (!slot.job && !slot.failed && slot.painted !== slot.key) {
        this.paint(index, slot)
        if (this.firstPaint) break
      }
    }
  }
  async paint(index, slot) {
    this.running++
    const job = slot.job = new AbortController(), key = slot.key
    try {
      if (this.source.measure && !this.sizes.has(index)) {
        const size = await this.source.measure(index)
        job.signal.throwIfAborted()
        if (!validSize(size)) throw Error('页面尺寸无效')
        const old = this.size(index)
        const anchor = this.anchor()
        this.sizes.set(index, size)
        if (old.width !== size.width || old.height !== size.height) {
          this.reflow(anchor)
          if (key !== slot.key) return
        }
      }
      const { width, height } = this.rect(index)
      // Leave room for both rasterizers rounding fractional dimensions up.
      const dpr = Math.min(devicePixelRatio || 1, 2, 8192 / Math.max(width, height),
        Math.sqrt(3990000 / (width * height)))
      const content = await this.source.paint(index, width, height, dpr, job.signal)
      if (job.signal.aborted) {
        for (const node of content) if (node.tagName === 'CANVAS') this.releaseCanvas(node)
        return
      }
      this.releaseCanvas(slot.node.querySelector('canvas'))
      slot.node.replaceChildren(...content)
      slot.painted = key
      if (this.firstPaint && index === this.current) { this.firstPaint(); this.firstPaint = null }
    } catch (e) {
      if (!job.signal.aborted) {
        slot.failed = true
        if (!slot.node.querySelector('canvas')) {
          const retry = document.createElement('button')
          retry.textContent = '此页未能显示，点此重试'
          retry.onclick = () => { slot.failed = false; this.schedule() }
          slot.node.replaceChildren(retry)
        }
        if (this.firstPaint && index === this.current && !slot.painted) this.firstError(e)
      }
    } finally {
      slot.job = null
      this.running--
      this.schedule()
    }
  }
  releaseCanvas(canvas) {
    if (!canvas) return
    canvas.getContext('bitmaprenderer')?.transferFromImageBitmap(null)
    canvas.width = canvas.height = 0
  }
  remove(index, slot) {
    slot.job?.abort()
    this.releaseCanvas(slot.node.querySelector('canvas'))
    slot.node.remove()
    this.slots.delete(index)
    this.source.release?.(index)
  }
}
