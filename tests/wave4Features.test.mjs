import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchCatalog, scanLibrary } from '../src/librarySearch.ts'
import { bindings, resolveKey } from '../src/shortcuts.ts'

test('Wave 4 multi-word AND search matches documents, tags, notes and body text', async () => {
  const entries = [
    {
      record: {
        id: 'd1',
        name: '量子笔记.md',
        path: 'C:\\docs\\量子笔记.md',
        tags: ['物理', '阅读'],
        notes: [
          {
            id: 'n1',
            quote: '波函数坍缩实验',
            at: 0,
            before: '',
            after: '',
            kind: 'highlight',
            color: '#ffcf46',
            memo: '需要复核观测条件',
            tags: ['待办'],
          },
        ],
        assets: [],
      },
      parents: ['junmd-home'],
      path: 'Home',
    },
    {
      record: {
        id: 'd2',
        name: '日常清单.md',
        path: 'C:\\docs\\日常清单.md',
        tags: ['生活'],
        notes: [],
        assets: [],
      },
      parents: ['junmd-home'],
      path: 'Home',
    },
  ]

  const hit = searchCatalog(entries, '量子 #物理', '', '')
  assert.ok(hit.hits.some((r) => r.id === 'd1'))
  assert.ok(!hit.hits.some((r) => r.id === 'd2'))

  const noteHit = searchCatalog(entries, '坍缩 复核', '', '')
  assert.equal(noteHit.hits.length, 1)
  assert.equal(noteHit.hits[0].note, 'n1')

  const miss = searchCatalog(entries, '量子 生活', '', '')
  assert.equal(miss.hits.length, 0)

  const bodies = new Map([
    ['d1', '第一段讨论拓扑绝缘体和表面态特征。'],
    ['d2', '今天买了苹果和咖啡。'],
  ])
  let finalBodies = []
  let finalCount = 0
  await scanLibrary(
    [
      { id: 'd1', path: 'C:\\docs\\量子笔记.md' },
      { id: 'd2', path: 'C:\\docs\\日常清单.md' },
    ],
    '拓扑 表面态',
    async (f) => bodies.get(f.id),
    () => false,
    (b, c, done) => {
      if (done) {
        finalBodies = b
        finalCount = c
      }
    },
  )
  assert.equal(finalCount, 1)
  assert.equal(finalBodies[0].id, 'd1')
})

test('Wave 4 power-user shortcuts resolve uniquely', () => {
  assert.equal(
    resolveKey({ ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, key: 'P', code: 'KeyP', isComposing: false }),
    'commandPalette',
  )
  assert.equal(
    resolveKey({ ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, key: '\\', code: 'Backslash', isComposing: false }),
    'splitRight',
  )
  assert.equal(
    resolveKey({ ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, key: '|', code: 'Backslash', isComposing: false }),
    'maximizePane',
  )
  assert.equal(
    resolveKey({ ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, key: 'N', code: 'KeyN', isComposing: false }),
    'notes',
  )
  assert.equal(
    resolveKey({ ctrlKey: false, shiftKey: false, altKey: true, metaKey: false, key: '`', code: 'Backquote', isComposing: false }),
    'nextPane',
  )
  assert.equal(bindings.commandPalette[1], 'Ctrl+Shift+P')
})
