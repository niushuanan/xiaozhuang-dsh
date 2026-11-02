/** Disposable test-owned app; never opens or quits a user's existing application. */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'

export async function launchFixture(ignoreQuit = false) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-memory-board-fixture-'))
  const app = join(directory, '内存看板验收.app'), contents = join(app, 'Contents'), binary = join(contents, 'MacOS', 'MemoryBoardFixture')
  await mkdir(join(contents, 'MacOS'), { recursive: true })
  await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>local.dsh.memory-board.acceptance</string><key>CFBundleName</key><string>内存看板验收</string><key>CFBundleExecutable</key><string>MemoryBoardFixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`)
  const source = join(directory, 'fixture.m')
  await writeFile(source, `#import <AppKit/AppKit.h>
@interface FixtureDelegate : NSObject <NSApplicationDelegate> @end
@implementation FixtureDelegate
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender { (void)sender; return getenv("MB_IGNORE_QUIT") ? NSTerminateCancel : NSTerminateNow; }
@end
int main(void) { @autoreleasepool { volatile char *memory = malloc(96*1024*1024); for (int i=0;i<96*1024*1024;i+=4096) memory[i]=1; [NSApplication sharedApplication]; [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular]; FixtureDelegate *delegate = [FixtureDelegate new]; NSApp.delegate = delegate; [NSApp finishLaunching]; [NSApp run]; free((void*)memory); } return 0; }
`)
  execFileSync('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-framework', 'AppKit', source, '-o', binary])
  const child = spawn(binary, [], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, ...(ignoreQuit ? { MB_IGNORE_QUIT: '1' } : {}) } })
  const done = once(child, 'exit')
  return { id: app, pid: child.pid, child, done, async cleanup() { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await done; await rm(directory, { recursive: true, force: true }) } }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const fixture = await launchFixture(process.argv.includes('--ignore-quit'))
  console.log(JSON.stringify({ id: fixture.id, pid: fixture.pid, name: '内存看板验收', ignoreQuit: process.argv.includes('--ignore-quit') }))
  await fixture.done
  await fixture.cleanup()
}
