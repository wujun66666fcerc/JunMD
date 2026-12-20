import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  actions,
  aliases,
  bindings,
  chord,
  hint,
  indexBindings,
  reserved,
  resolveKey,
} from '../src/shortcuts.ts'

test('Every primary shortcut and alias resolves uniquely and can be recorded', () => {
  const lookup = indexBindings()
  assert.equal(lookup.size, actions.length + Object.keys(aliases).length)
  for (const id of actions) {
    const key = bindings[id][1]
    assert.equal(reserved(key), false, key)
    assert.equal(lookup.get(key), id)
    if (aliases[id]) assert.equal(lookup.get(aliases[id]), id)
  }
  for (const key of [
    'Ctrl+Z',
    'Ctrl+Shift+Z',
    'Ctrl+X',
    'Ctrl+C',
    'Ctrl+Shift+C',
    'Ctrl+V',
    'Ctrl+A',
    'F2',
    'Alt+F4',
    'F5',
    'Ctrl+Shift+I',
  ])
    assert(reserved(key), key)
})
test('Use physical punctuation and number keys under Chinese and shifted layouts, defer to composition', () => {
  const event = { ctrlKey: true, key: '】', code: 'BracketRight' }
  assert.equal(resolveKey(event), 'indent')
  assert.equal(resolveKey({ ...event, code: '', key: '【' }), 'outdent')
  assert.equal(resolveKey({ ...event, shiftKey: true, key: '}' }), 'bullet')
  assert.equal(resolveKey({ ...event, code: 'Digit1', key: '!', shiftKey: true }), 'outline')
  assert.equal(resolveKey({ ...event, key: '，', code: 'Comma' }), 'settings')
  assert.equal(resolveKey({ ...event, isComposing: true }), undefined)
  assert.equal(resolveKey({ ...event, ctrlKey: false }), undefined)
  assert.equal(chord({ ...event, key: 'Control', code: 'ControlLeft' }), '')
})
test('A binding change releases both defaults and updates the menu, clearing does not restore', () => {
  const ctrl = (key) => ({ ctrlKey: true, key, code: 'Key' + key })
  const alias = { ...ctrl('T'), shiftKey: true }
  assert.equal(resolveKey(alias), 'table')
  const prefs = { table: 'Ctrl+J', inline: '', save: 'Ctrl+Shift+T' }
  assert.equal(resolveKey(ctrl('T'), prefs), undefined)
  assert.equal(resolveKey({ ...ctrl('E'), shiftKey: true }, prefs), undefined)
  assert.equal(resolveKey(ctrl('J'), prefs), 'table')
  assert.equal(resolveKey(alias, prefs), 'save')
  assert.equal(hint('save', prefs), 'Ctrl Shift T')
  assert.equal(resolveKey(alias, {}), 'table')
})
