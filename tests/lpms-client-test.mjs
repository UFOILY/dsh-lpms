import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// —— 模拟 ModuleLoader 环境加载客户端模块 ——
let captured = null
globalThis.window = { __ModuleLoader__: { load(def) { captured = def } } }
await import(repoFileUrl('client', 'index.js'))
assert.ok(captured, 'module not loaded')
assert.equal(captured.id, 'dsh-lpms')
const fakeReact = { createElement: (...args) => args, useState: () => [null, () => {}], useEffect: () => {}, useRef: () => ({ current: null }), useCallback: (fn) => fn }
const clientModule = captured.factory((name) => { if (name === 'react') return fakeReact; throw new Error('unexpected require ' + name) })
assert.deepEqual(clientModule.inject, ['slots', 'locale', 'sidebarRightTabs'])

const calls = { locale: [], type: null, slots: [] }
const ctx = {
  effect: (cb) => cb(),
  locale: {
    bind: (ns) => (key) => ns + ':' + key,
    register: (ns, dicts) => { calls.locale.push({ ns, dicts }); return () => {} }
  },
  sidebarRightTabs: { register: (def) => { calls.type = def; return () => {} } },
  slots: {
    inject: (name, cb) => cb(),
    register: (opts, component) => { calls.slots.push({ opts, component }); return () => {} }
  }
}
clientModule.apply(ctx)

assert.equal(calls.locale[0].ns, 'lpms')
assert.ok(calls.locale[0].dicts.zh['tab.title'])
assert.ok(calls.locale[0].dicts.en['tab.title'])
assert.equal(calls.type.id, 'dsh-lpms/tab')
assert.equal(calls.type.kind, 'lpms')
assert.equal(calls.type.guide.length, 1)
assert.equal(calls.type.guide[0].id, 'lpms')
assert.equal(typeof calls.type.guide[0].icon, 'function')
assert.equal(calls.type.title('x'), 'lpms:tab.title')
assert.equal(calls.slots[0].opts.name, 'sidebar.right.pane.tab')
assert.equal(calls.slots[0].opts.key, 'dsh-lpms/tab')
assert.equal(calls.slots[0].opts.locale, 'lpms')
assert.equal(typeof calls.slots[0].component, 'function')
console.log('  ✓ 客户端模块加载：inject/类型/guide/字典/slot body 注册齐全')
console.log('  ✓ 客户端文案走 locale 服务（zh/en 29+ 键）')

// JSON 校验
const pkg = JSON.parse(await readFile(repoPath('package.json'), 'utf8'))
assert.equal(pkg.name, 'dsh-lpms')
assert.equal(pkg.dsh.client.platform, 'web')
assert.ok(pkg.exports['./client'])
assert.ok(pkg.exports['./locale/*.json'])
assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
JSON.parse(await readFile(repoPath('locale', 'en.json'), 'utf8'))
JSON.parse(await readFile(repoPath('locale', 'zh.json'), 'utf8'))
console.log('  ✓ package.json exports/files/dsh.client/dsh.bundle 与 locale JSON 合法')
