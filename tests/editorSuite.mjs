import './qaRuntime.mjs'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { auditProfiles } from './qaProfiles.mjs'

const checks = [
  'driverBoot',
  'appIcon',
  'clipboard',
  'linkLibrary',
  'focusSafety',
  'contextPaste',
  'diskSafety',
  'recoverySafety',
  'saveBoundaries',
  'orphanDraft',
  'versionCompare',
  'closeSafety',
  'parser',
  'saveAsAssets',
  'assetHistory',
  'assetRollback',
  'saveAsLibrary',
  'saveAsError',
  'saveAsRace',
  'saveAsState',
  'firstSave',
  'userDocuments',
  'moveAssets',
  'moveHistory',
  'moveDuringSave',
  'moveRace',
  'moveRace --recreated',
  'moveScale',
  'renameValidation',
  'external',
  'missingUndo',
  'reopen',
  'relinkSafety',
  'spacing',
  'quotes',
  'quoteInput',
  'tableClipboard',
  'blockEdges',
  'navigation',
  'headingText',
  'footnoteLinks',
  'editSafety',
  'findKeys',
  'findLong',
  'findVisibility',
  'searchProjection',
  'noteAnchors',
  'notes',
  'repeatNotes',
  'noteSource',
  'notePersistence',
  'noteScale',
  'longRuns --scripts',
  'longRuns --compare',
  'longTyping',
  'longPassage',
  'longPassage --live',
  'longDrop',
  'globalKeys',
  'globalFocus',
  'globalRefresh',
  'globalTarget',
  'globalLoad',
  'globalLoad --sparse',
  'replaceAll',
  'sourceAnchors',
  'readingReturn',
  'editGeometry',
  'toggleViewport',
  'nestedLanding',
  'typingLatency',
  'panes',
  'outlineKeys',
  'outlineKeys --plain',
  'outlineWrite',
  'outlineLong',
  'outlineScroll',
  'countLayout',
  'paneEdits',
  'paneEdits --live',
  'paneEdits --read',
  'paneRepeat',
  'paneMedia',
  'panePassage',
  'panePassage --raw',
  'panePassage --live',
  'panePassage --compare',
  'paneBurst',
  'typingLatency --split',
  'typingLatency --shared',
  'compareReflow',
  'marginNotes',
  'pasteIntent',
  'authoring',
  'pairing',
  'transfer',
  'language',
  'diagrams',
  'quickInsert',
  'codeLines',
  'export',
  'headingExport',
  'exportLabels',
  'exportStress',
]
const requested = process.argv.slice(2)
for (const id of requested)
  if (!checks.some((check) => check.split(' ')[0] === id)) throw Error('未知用例 ' + id)
const cases = requested.length ? checks.filter((check) => requested.includes(check.split(' ')[0])) : checks
const batch = auditProfiles()
console.log('Editor suite', cases.length, path.relative('.', batch.root))
const start = Date.now()
for (const [index, check] of cases.entries()) {
  const [name, ...args] = check.split(' ')
  console.log('[' + (index + 1) + '/' + cases.length + '] ' + check)
  const child = fork(path.join('tests', name + '.mjs'), args, {
    env: { ...process.env, JUNMD_QA_BATCH: path.basename(batch.root) + '/' + (index + 1) },
    windowsHide: true,
  })
  child.on('message', batch.remember)
  const [code, signal] = await once(child, 'exit')
  if (code !== 0) throw Error(check + ' failed ' + (signal ?? code))
}
const removed = await batch.release()
console.log(
  'PASS editor suite in seconds',
  Math.round((Date.now() - start) / 1000),
  'released WebView folders',
  removed,
)
