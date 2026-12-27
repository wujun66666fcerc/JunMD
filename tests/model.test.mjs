import test from 'node:test'
import assert from 'node:assert/strict'
import { anchor, locate } from '../src/noteAnchors.ts'
import {
  resolve,
  relative,
  image,
  key,
  panes,
  pane,
  cut,
  move,
  withHome,
  homeId,
  originalMoves,
  nameIssue,
  flatten,
  prune,
  tags,
} from '../src/model.ts'

test('tag names keep internal spaces and sharp signs, paste deduplicates in input order', () => {
  assert.deepEqual(tags(' #复习, C#，Project A\r\n复习 \n#C#'), ['复习', 'C#', 'Project A'])
  assert.deepEqual(tags(' # ,  ， \n'), [])
})

test('a directory change only relocates affected originals, never an import or another branch', () => {
  const root = String.raw`D:\资料\UserData`
  const entries = ['managed', 'manual', 'external', 'removed'].map((doc) => ({
    id: 'row-' + doc,
    doc,
    children: [],
  }))
  const records = Object.fromEntries(
    [...entries.map((e) => e.doc), 'pending'].map((id) => [
      id,
      { id, userFile: true, path: root + '\\Home\\旧\\' + id + '.md' },
    ]),
  )
  delete records.manual.userFile
  records.removed.removedFromLibrary = true
  records.external.path = root + '-backup\\旧\\external.md'
  records.pending.path = root + '\\Home\\临时\\pending.md'
  const tree = [
    {
      id: homeId,
      name: 'Home',
      children: [
        { id: 'dir', name: '旧', children: entries },
        { id: 'pending', doc: 'pending', children: [] },
      ],
    },
  ]
  const next = structuredClone(tree)
  next[0].children.reverse()
  assert.deepEqual(originalMoves(tree, next, records, root), [])
  next[0].children[1].name = '新'
  assert.deepEqual(originalMoves(tree, next, records, root), [
    {
      id: 'managed',
      path: records.managed.path,
      dest: root + '\\Home\\新\\managed.md',
      folders: ['Home', '新'],
    },
  ])
})

test('rename identifies a correctable range without cutting an emoji or losing the extension', () => {
  const max = 255 - '.md'.length
  const long = '图'.repeat(max - 1) + '🌅'
  assert.equal(nameIssue('图'.repeat(max), max), undefined)
  const issue = nameIssue(long, max)
  assert.equal(long.slice(issue.start, issue.end), '🌅')
  for (const s of ['.书目', 'COM12', '春日 · 旅行📚']) assert(!nameIssue(s))
  for (const s of ['记录.', '相片/原图', '合并\u202E名', 'LPT².txt', 'nul.原件']) assert(nameIssue(s))
})

test('Windows paths and Chinese names round trip', () => {
  const dir = 'D:\\资料\\有 空格'
  for (const input of [
    'file:///D:/资料/有%20空格/图.png',
    'D:\\资料\\有 空格\\图.png',
    './图.png',
    '../有 空格/图.png',
  ])
    assert.equal(resolve(input, dir), dir + '\\图.png')
  for (const path of [dir + '\\a.png', 'D:\\资料\\说明.md', 'E:\\Other\\a.md'])
    assert.equal(key(resolve(relative(path, dir), dir)), key(path))
})
test('Shared Windows folders keep the server and share when resolving or inserting links', () => {
  const share = '\\\\资料服务器\\研发'
  const folder = share + '\\读书\\章节'
  assert.equal(resolve('../附录.md', folder), share + '\\读书\\附录.md')
  assert.equal(resolve('/说明.md', folder), share + '\\说明.md')
  assert.equal(resolve('../../../../说明.md', folder), share + '\\说明.md')
  assert.equal(resolve(share + '\\读书\\..\\说明.md', folder), share + '\\说明.md')
  for (const dest of [
    share + '\\其他\\资料.md',
    '\\\\资料服务器\\归档\\资料.md',
    '\\\\另一台\\研发\\资料.md',
    'D:\\本地\\资料.md',
  ]) {
    const link = relative(dest, folder)
    assert.equal(key(resolve(link, folder)), key(dest))
  }
  assert.equal(relative('D:/资料/示例.md', 'D:\\资料'), '示例.md')
})
test('A literal # in a local path is part of the filename, not a web fragment', () => {
  assert.equal(image('C:\\图.png#注释.md'), false)
  assert.equal(image('C:\\图.png#目录\\说明.md'), false)
  assert.equal(image('C:\\资料#1\\封面.jpg'), true)
  assert.equal(image('https://example.org/封面.jpg?width=512#top'), true)
  assert.equal(image('https://example.org/封面.svg#layer1'), true)
  assert.equal(image('data:image/png;base64,AQ=='), true)
})
test('anchors move with sentences and detach if missing or ambiguous', () => {
  const n = { quote: '关注原句' }
  const source = '笔记前文关注原句后面'
  anchor(n, source, 4)
  assert.equal(locate(n, '开头' + source), 6)
  assert.equal(locate(n, '前后文'), -1)
  assert.equal(locate(n, '关注原句/关注原句'), -1)
  assert.equal(locate(n, source + '关注原句'), 4)
})
test('incomplete context still locates a unique quote but never guesses between repeats', () => {
  const n = { quote: '湖边', at: 0 }
  assert.equal(locate(n, '湖边'), 0)
  assert.equal(locate(n, '湖边和湖边'), -1)
})
test('deleting a duplicate does not redirect the annotation or corrupt undo', () => {
  const first = '北京，带伞，坐地铁。',
    second = '杭州，带伞，步行。'
  for (const [kept, removed, source] of [
    [first, second, first + second],
    [second, first, first + second],
  ]) {
    const n = { quote: '带伞' }
    const at = source.indexOf(kept) + kept.indexOf(n.quote)
    anchor(n, source, at)
    assert.equal(locate(n, removed), -1)
    assert.equal(locate({ ...n, at: -1 }, source), at)
    assert.equal(locate(n, kept), kept.indexOf(n.quote))
    assert.equal(locate(n, '开篇' + source), at + 2)
  }
})
test('identical surroundings use occurrence order only when unambiguous', () => {
  const n = { quote: '🌙' }
  const p = '月色'.repeat(22) + n.quote + '山河'.repeat(22)
  const source = p + p
  for (const at of [source.indexOf(n.quote), source.lastIndexOf(n.quote)]) {
    anchor(n, source, at)
    assert.equal(locate(n, '序' + source), at + 1)
    assert.equal(locate(n, '🌙无关' + source), at + 4)
    assert.equal(locate(n, p), -1)
    assert.equal(locate({ ...n, at: -1 }, source), at)
    assert.equal(locate(n, source + p), -1)
  }
  anchor(n, p, p.indexOf(n.quote))
  assert.equal(n.repeat, undefined)
})
test('split removal keeps the other side and its state', () => {
  const a = pane(),
    b = pane(),
    c = pane()
  const layout = {
    axis: 'row',
    ratio: 0.4,
    a: { pane: a },
    b: { axis: 'column', ratio: 0.6, a: { pane: b }, b: { pane: c } },
  }
  assert.deepEqual(panes(cut(layout, b.id)), [a, c])
  assert.deepEqual(panes(cut(layout, a.id)), [b, c])
})
test('Home migration and reorder preserve ancestry and keep files out of roots', () => {
  const e = (id, children = [], doc) => ({ id, children, doc })
  const tree = withHome([
    e('z', [], 'z'),
    e('db', [e('A', [e('B')]), e('x', [], 'x'), e('y', [], 'y')]),
    e('other', [e('folder')]),
  ])
  assert.equal(tree[0].id, homeId)
  assert.equal(tree[0].children[0].doc, 'z')
  assert.deepEqual(withHome(tree), tree)
  assert.equal(move(tree, ['A'], 'B'), null)
  assert.equal(move(tree, ['x'], '', 'db'), null)
  assert.equal(move(tree, [homeId], 'db'), null)
  assert.equal(move(tree, ['other'], '', homeId), null)
  assert.equal(move(tree, ['A'], '', 'db')[1].id, 'A')
  assert.equal(move(tree, ['db'], 'folder')[1].children[0].children[0].id, 'db')
  const moved = move(tree, ['y', 'x'], 'other', 'folder')
  assert.deepEqual(
    moved[2].children.map((n) => n.id),
    ['x', 'y', 'folder'],
  )
  assert.equal(flatten(prune(tree, ['A'])).length, 7)
  assert.equal(tree[1].children.length, 3)
})
