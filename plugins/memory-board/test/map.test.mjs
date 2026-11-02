import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutMap, formatMemory } from '../src/map.js'

test('rectangles fill the canvas and preserve relative memory areas', () => {
  const apps = [{ id: 'a', bytes: 7 }, { id: 'b', bytes: 4 }, { id: 'c', bytes: 2 }, { id: 'd', bytes: 1 }]
  const tiles = layoutMap(apps, 1000, 600)
  assert.equal(tiles.length, apps.length)
  for (const tile of tiles) {
    assert.ok(Math.abs(tile.width * tile.height / 600000 - tile.app.bytes / 14) < 0.00001)
    assert.ok(tile.x >= 0 && tile.y >= 0 && tile.x + tile.width <= 1000.001 && tile.y + tile.height <= 600.001)
  }
  for (let a = 0; a < tiles.length; a++) for (let b = a + 1; b < tiles.length; b++) {
    const l = tiles[a], r = tiles[b]
    assert.ok(l.x + l.width <= r.x + .001 || r.x + r.width <= l.x + .001 || l.y + l.height <= r.y + .001 || r.y + r.height <= l.y + .001)
  }
})

test('small applications remain discoverable and memory units are readable', () => {
  assert.equal(layoutMap([], 900, 600).length, 0)
  const apps = Array.from({ length: 35 }, (_, i) => ({ id: String(i), bytes: 100 + i }))
  assert.equal(layoutMap(apps, 900, 600).length, 35)
  assert.equal(formatMemory(1024 ** 3 * 1.5), '1.5 GB')
  assert.equal(formatMemory(1024 ** 2 * 80), '80 MB')
})
