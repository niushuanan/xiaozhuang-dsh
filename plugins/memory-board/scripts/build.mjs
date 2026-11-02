/** Build this plugin, including the local macOS measurement helper. */
import { cp, mkdir, rename } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { build } from 'tsdown'

const root = new URL('../', import.meta.url)
await mkdir(new URL('lib', root), { recursive: true })
await cp(new URL('src', root), new URL('lib', root), { recursive: true })
await build({ entry: { client: fileURLToPath(new URL('src/client.js', root)) }, outDir: fileURLToPath(new URL('lib', root)),
  format: 'iife', outExtensions: () => ({ js: '.js' }), platform: 'browser', target: 'es2022', dts: false, clean: false, config: false })
await rename(new URL('lib/client.iife.js', root), new URL('lib/client.js', root))
if (process.platform === 'darwin') {
  execFileSync('/usr/bin/xcrun', ['clang', '-O2', '-fobjc-arc', '-Wall', '-Wextra', '-Werror',
    '-framework', 'Foundation', '-framework', 'AppKit',
    fileURLToPath(new URL('native/memory-board.m', root)), '-o', fileURLToPath(new URL('lib/memory-board-native', root))], { stdio: 'inherit' })
}
