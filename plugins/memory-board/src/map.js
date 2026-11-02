/** Binary treemap; every rectangle's area is proportional to application footprint. */
export function layoutMap(apps, width, height) {
  const tiles = []
  function split(items, x, y, w, h) {
    if (!items.length) return
    if (items.length === 1) { tiles.push({ app: items[0], x, y, width: w, height: h }); return }
    const total = items.reduce((sum, app) => sum + app.bytes, 0)
    let index = 1, first = items[0].bytes
    while (index < items.length - 1 && Math.abs(first + items[index].bytes - total / 2) < Math.abs(first - total / 2)) first += items[index++].bytes
    const ratio = first / total
    if (w >= h) { split(items.slice(0, index), x, y, w * ratio, h); split(items.slice(index), x + w * ratio, y, w * (1 - ratio), h) }
    else { split(items.slice(0, index), x, y, w, h * ratio); split(items.slice(index), x, y + h * ratio, w, h * (1 - ratio)) }
  }
  split(apps.filter(app => app.bytes > 0), 0, 0, width, height)
  return tiles
}

/** Format binary memory units to match macOS Activity Monitor. */
export function formatMemory(bytes) {
  if (bytes == null) return '—'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}
