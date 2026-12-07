// Invoked on demand inside the pinned Word layout worker. Its retained pages
// carry the actual paragraph positions, including automatic page breaks.
export function wordOutline(layout, source) {
  const headings = [], bookmarks = [], parents = [], seen = new Set(), named = new Set()
  for (const page of layout.pages) {
    const positions = new Map()
    for (const block of page.layers.body) {
      if (block.kind !== 'paragraph') continue
      const y = block.flowBounds.yPt / page.geometry.heightPt
      positions.set(block.id, y)
      if (block.source.story !== 'body' || block.source.path.length !== 1) continue
      const id = block.source.path[0]
      if (seen.has(id)) continue
      const paragraph = source.blocks.resolve(block.source)
      const style = /^Heading\s*([1-9])$/i.exec(paragraph.styleId || '')
      const level = paragraph.outlineLevel ?? (style ? Number(style[1]) - 1 : 9)
      if (!(level >= 0 && level < 9)) continue
      const title = paragraph.runs.map((run) => run.text || '').join('').trim()
      if (!title) continue
      seen.add(id)
      const item = { title, page: page.pageIndex, y, children: [] }
      while (parents.length && parents.at(-1).level >= level) parents.pop()
      ;(parents.at(-1)?.item.children || headings).push(item)
      parents.push({ item, level })
    }
    for (const mark of page.bookmarkStarts) {
      if (!mark.name || mark.name.startsWith('_') || named.has(mark.name)) continue
      named.add(mark.name)
      bookmarks.push({ title: mark.name, page: page.pageIndex, y: positions.get(mark.nodeId) || 0 })
    }
  }
  return [...(headings.length ? [{ title: '标题', children: headings }] : []),
          ...(bookmarks.length ? [{ title: '命名书签', children: bookmarks }] : [])]
}
