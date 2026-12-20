import test from 'node:test'
import assert from 'node:assert/strict'
import { homeId, prepareMove } from '../src/model.ts'
import { branchEnd, endAt, tailReach, layoutTree, rowAt, slotAt, rowHeight } from '../src/treeLayout.ts'

const file = (id) => ({ id, name: id, doc: id, children: [] })
const folder = (id, children = [], fold = false) => ({ id, name: id, children, fold })
const makeTree = () => [
  folder(homeId, [file('a'), file('b'), folder('c', [file('d'), file('e')]), file('f')]),
  folder('g', [folder('h', [file('i')], true)]),
]
test('Every hover is a fresh projection. A descendant travels once and temporary expansion cannot leak', () => {
  const tree = makeTree()
  const snapshot = structuredClone(tree)
  const drag = prepareMove(tree, ['f', 'e', 'c'])
  assert.deepEqual([...drag.roots], ['c', 'f'])
  assert.equal(drag.project('c'), null)
  assert.equal(drag.project('e'), null)
  assert.equal(drag.project(''), null)
  assert.equal(drag.project('not-found'), null)
  const folded = drag.project('h')
  assert.deepEqual(
    layoutTree(folded, drag.roots)
      .rows.filter((r) => r.carried)
      .map((r) => r.node.id),
    ['c', 'd', 'e', 'f'],
  )
  assert.equal(folded[1].children[0].fold, false)
  const next = drag.project(homeId, 'b')
  assert.equal(next[1].children[0].fold, true)
  assert.deepEqual(
    next[0].children.map((n) => n.id),
    ['a', 'c', 'f', 'b'],
  )
  assert.deepEqual(tree, snapshot)
})
test('Insertion before a moving group follows the next remaining sibling; the Home boundary is fixed', () => {
  const tree = makeTree()
  assert.equal(prepareMove(tree, [homeId]), undefined)
  assert.equal(prepareMove(tree, ['g']).project('', homeId), null)
  assert.equal(prepareMove(tree, ['a']).project('b'), null)
  for (const before of ['a', 'b', 'c']) {
    const next = prepareMove(tree, ['b', 'a']).project(homeId, before)
    assert.deepEqual(
      next[0].children.map((n) => n.id),
      ['a', 'b', 'c', 'f'],
    )
  }
  const folderOnly = prepareMove(tree, ['c', 'e'])
  assert.equal(folderOnly.files, false)
  assert.equal(folderOnly.project('', 'g')[1].id, 'c')
})
test('Hit testing covers fractional offsets, branch ends, folding, root promotion and before/after/in', () => {
  const { rows, height } = layoutTree(makeTree())
  assert.deepEqual(
    rows.map((r) => r.node.id),
    [homeId, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
  )
  assert.deepEqual(
    rows.map((r) => r.lines),
    ['', '1', '1', '1', '11', '10', '0', '', '0'],
  )
  rows.forEach((r, i) => {
    assert.equal(rowAt(rows, r.top - 0.2), i)
    assert.equal(rowAt(rows, r.top + rowHeight - 0.1), i)
    assert.equal(rowAt(rows, r.top + rowHeight), i + 1)
  })
  assert.equal(rowAt(rows, height), rows.length)
  const on = (r, y, files = true) => slotAt(r, r.top + y, files, homeId)
  assert.equal(on(rows[3], 16).inside, 'c')
  assert.equal(on(rows[3], 2).before, 'c')
  assert.deepEqual(on(rows[3], 31), { parent: 'c', inside: 'c', before: 'd' })
  assert.equal(on(rows[3], 16).before, on(rows[4], 2).before)
  assert.equal(on(rows[3], 16).parent, on(rows[4], 2).parent)
  assert.equal(on(rows[8], 16).before, 'i')
  assert.equal(on(rows[0], 32).before, 'a')
  assert.equal(branchEnd(rows[3], rows[4], 0, false), undefined)
  assert.deepEqual(branchEnd(rows[5], rows[6], 1, true), { parent: homeId, before: 'f' })
  assert.equal(branchEnd(rows[6], rows[7], 0, true), undefined)
  assert.deepEqual(branchEnd(rows[6], rows[7], 0, false), { parent: '', before: 'g' })
  assert.equal(on(rows[7], 1).inside, 'g')
  assert.deepEqual(on(rows[7], 1, false), { parent: '', before: 'g' })
  assert.equal(on(rows[0], 1, false).inside, homeId)
})
test('A long selection can be reversed repeatedly without changing the original tree or its sibling order', () => {
  const items = Array.from({ length: 1000 }, (_, i) => file('id' + i))
  const tree = [folder(homeId, items), folder('other')]
  const drag = prepareMove(
    tree,
    items
      .slice(100, 900)
      .map((n) => n.id)
      .reverse(),
  )
  for (const index of [0, 995, 45, 999, 20, 910]) {
    const result = drag.project(homeId, items[index].id)
    const arr = result[0].children
    assert.equal(arr.length, items.length)
    assert.equal(arr[arr.indexOf(items[index]) - 1], items[899])
    assert.equal(new Set(arr).size, items.length)
    assert.equal(result[1], tree[1])
  }
  assert.equal(tree[0].children[100].id, 'id100')
})

test('Drag the last child beyond its own row to become a sibling of the folder', () => {
  const tree = [folder(homeId, [folder('notes', [file('day'), file('night')])])]
  const move = prepareMove(tree, ['night'])
  for (const state of [tree, move.project(homeId)]) {
    const layout = layoutTree(state, move.roots)
    const bottom = layout.rows.at(-1).top + rowHeight
    function hit(d) {
      return endAt(layout, rowAt(layout.rows, bottom + d), bottom + d, 5, true, move.roots)
    }
    for (const d of [0, 0.01, 35, 70, tailReach - 0.01]) assert.deepEqual(hit(d), { parent: homeId })
    assert.equal(hit(tailReach), undefined)
    assert.equal(hit(170), undefined)
  }
  const t = layoutTree(tree)
  assert.deepEqual(endAt(t, 3, t.height - 7, 4, true, move.roots), { parent: homeId })
  assert.equal(endAt(t, 3, t.height - 9, 4, true, move.roots), undefined)
  assert(!move.atOrigin(homeId))
  assert(move.atOrigin('notes'))
})
test('Library seams, folded last library and promotion have distinct destinations', () => {
  const tree = makeTree()
  tree[1].fold = true
  const t = layoutTree(tree)
  const roots = new Set(['e'])
  const gap = t.rows.at(-1).top - 0.5
  assert.deepEqual(endAt(t, rowAt(t.rows, gap), gap, 3, true, roots), { parent: homeId })
  assert.equal(endAt(t, t.rows.length, t.height, 2, true, roots), undefined)
  assert.deepEqual(endAt(t, t.rows.length, t.height, 0, false, new Set(['c'])), { parent: '' })
  tree[1].fold = false
  const expanded = layoutTree(tree)
  assert.deepEqual(endAt(expanded, expanded.rows.length, expanded.height + 24, 2, true, roots), {
    parent: 'g',
  })
})
test('Only one contiguous sibling group returned to its original gap is a no-op', () => {
  const tree = makeTree()
  const group = prepareMove(tree, ['c', 'b', 'd'])
  for (const before of ['b', 'c', 'f']) assert(group.atOrigin(homeId, before))
  assert(!group.atOrigin(homeId, 'a'))
  assert(!group.atOrigin('g', 'f'))
  for (const ids of [
    ['a', 'c'],
    ['a', 'd'],
    ['d', 'f'],
  ]) {
    const m = prepareMove(tree, ids)
    for (const parent of ['c', homeId])
      for (const before of ['a', 'b', 'f', undefined]) assert(!m.atOrigin(parent, before))
  }
  assert(!prepareMove(tree, [], [file('incoming')]).atOrigin(homeId))
  assert(prepareMove(tree, ['g']).atOrigin(''))
})

test('Fast no-op detection agrees with the committed hierarchy for all visible selections and gaps', () => {
  const tree = makeTree()
  const { rows } = layoutTree(tree)
  const ids = rows.slice(1).map((r) => r.node.id)
  const gaps = [
    ...rows.map((r) => [r.parents.at(-1) ?? '', r.node.id]),
    ...rows.filter((r) => !r.node.doc).map((r) => [r.node.id]),
    [''],
  ]
  const signature = (tree) => layoutTree(tree).rows.map(({ node, parents }) => [node.id, ...parents])
  const start = JSON.stringify(signature(tree))
  let tested = 0
  for (let bits = 1; bits < 2 ** ids.length; bits++) {
    const selected = ids.filter((_, i) => bits & (1 << i))
    const drag = prepareMove(tree, selected)
    for (const [parent, before] of gaps) {
      const sorted = drag.project(parent, before)
      if (!sorted) continue
      const same = start === JSON.stringify(signature(sorted))
      assert.equal(drag.atOrigin(parent, before), same, JSON.stringify({ selected, parent, before }))
      tested++
    }
  }
  assert(tested > 1000)
  assert.equal(JSON.stringify(signature(tree)), start)
})
