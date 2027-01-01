// cadora: T-961 C1
// cadora: T-961 C2
// Owner：T-961。原因：验收多次手工发现同一类误删——存活进程占着实例目录，巡检读它的描述符被拒，却当成没人用而删掉
// （最近一次 R-4058：进程只是叫 sshd-session，只打开了 data 目录）。这里用真的 cadora server 和 space run 重做一遍。
// 后来又发现：进程 mmap 了 data/control.db 再关掉描述符，描述符列表里没有它，也被误删。
// 再后来：目录里先扫到一个 FIFO，检查就提前结束，后面开着的文件没查到；别的用户或组的进程只打开目录，也查不到。
// 规则：读不到不等于没在用。只有系统能证明不是验收启动的进程才不算，进程名不算证明。
//
//   node web/e2e/regression/t961-verify-cache-reclaim.mjs
//
// 不涉及界面，不开浏览器，也不用传入的预览地址。家目录换成临时目录，不碰真的验收缓存。需要 Go 和 Linux 的 /proc。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'linux' || process.getuid() === 0) {
  console.log('跳过：只有 Linux 的普通用户才会遇到读不到的进程')
  process.exit(0)
}
const repo = fileURLToPath(new URL('../../../', import.meta.url))
// 放在家目录的缓存里：有的空间 /tmp 不能执行程序。
mkdirSync(join(homedir(), '.cache'), { recursive: true })
const tmp = mkdtempSync(join(homedir(), '.cache', 'cadora-t961-'))
const children = new Set()
const stop = (child, signal = 'SIGTERM') => new Promise((done) => {
  if (child.exitCode !== null || child.signalCode) return done()
  child.once('exit', done)
  child.kill(signal)
})
function start(cmd, args, options) {
  const child = spawn(cmd, args, options)
  children.add(child)
  return child
}
async function until(what, ok, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    if (await ok()) return
  }
  throw Error(`等不到：${what}`)
}

try {
  const gotmp = join(tmp, 'build')
  mkdirSync(gotmp)
  const goEnv = { ...process.env, GOTMPDIR: gotmp }
  const cadora = join(tmp, 'cadora')
  const helper = join(tmp, 'space.test') // TestT961HiddenProcess：不让同一用户读它文件信息的进程
  execFileSync('go', ['build', '-buildvcs=false', '-o', cadora, './cmd/cadora'], { cwd: repo, env: goEnv, stdio: 'inherit' })
  execFileSync('go', ['test', '-c', '-o', helper, './internal/space'], { cwd: repo, env: goEnv, stdio: 'inherit' })

  const home = join(tmp, 'home')
  mkdirSync(home)
  const env = { ...process.env, HOME: home }
  const serverData = join(tmp, 'server')
  const spaceData = join(tmp, 'space')
  const port = await new Promise((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)) })
  })
  const url = `http://127.0.0.1:${port}`
  execFileSync(cadora, ['user', 'set-password', 'verify', '--data', serverData], { env, input: 'verify-password-123\n' })
  const server = start(cadora, ['server', '--data', serverData, '--addr', `127.0.0.1:${port}`], { env, stdio: 'ignore' })
  await until('服务就绪', () => fetch(`${url}/healthz`).then((r) => r.ok, () => false))
  const login = await fetch(`${url}/api/v1/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'verify', password: 'verify-password-123' }),
  })
  assert.equal(login.status, 200)
  const invite = await fetch(`${url}/api/v1/spaces/invites`, {
    method: 'POST', body: '{}', headers: {
      'content-type': 'application/json', 'x-csrf-token': (await login.json()).csrf,
      cookie: login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '),
    },
  })
  assert.equal(invite.status, 200)
  execFileSync(cadora, ['space', 'join', url, '--invite', (await invite.json()).code, '--name', 't961', '--data', spaceData], { env, stdio: 'ignore' })

  // 名字要机器上别的进程的命令里都没有：命令里提到目录也算在用。
  const id = `${Date.now()}${process.pid}`
  const instance = join(home, '.cache', 'cadora-verify', id)
  const build = join(home, '.cache', 'cadora-gotmp', `go-build${id}`)
  const files = [join(instance, 'cadora'), join(instance, 'data', 'control.db'), join(build, 'b001', 'x.test')]
  function seed() {
    for (const dir of [join(instance, 'data'), join(build, 'b001')]) mkdirSync(dir, { recursive: true })
    for (const file of files) writeFileSync(file, 'x')
    const old = Date.now() / 1000 - 2 * 3600
    utimesSync(build, old, old)
  }

  // 启动空间，等启动时的那一遍清理做完，返回日志。
  async function patrol() {
    let log = ''
    const space = start(cadora, ['space', 'run', '--data', spaceData, '--no-auto-update'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const out of [space.stdout, space.stderr]) out.on('data', (b) => { log += b })
    try {
      await until('清理结束', () => log.includes('cleanup summary') || space.exitCode !== null, 60)
      assert.ok(log.includes('cleanup summary'), `空间提前退出：\n${log}`)
    } finally {
      await stop(space)
    }
    return log
  }
  const lines = (log, kind, dir) => log.split('\n').filter((l) => l.includes(`cleanup ${kind}verify-cache path="${dir}"`))

  async function hidden(name, path) {
    const fd = openSync(path, 'r')
    const child = start(helper, ['-test.run=^TestT961HiddenProcess$'], { cwd: '/', env: { ...env, T961_HIDDEN: name }, stdio: ['pipe', 'pipe', 'inherit', fd] })
    closeSync(fd)
    let out = ''
    child.stdout.on('data', (b) => { out += b })
    await until('占用进程就绪', () => out.includes('ready'))
    assert.throws(() => readlinkSync(`/proc/${child.pid}/fd/3`), { code: 'EACCES' })
    return child
  }

  for (const [name, path] of [
    ['sshd-session', join(instance, 'data')], ['sshd-session', join(build, 'b001')],
    ['holder', join(instance, 'data')], ['holder', join(instance, 'data', 'control.db')],
  ]) {
    seed()
    const child = await hidden(name, path)
    const log = await patrol()
    const what = `${name} 打开着 ${path.slice(home.length)}`
    assert.equal(child.exitCode, null, '占用进程应该还活着')
    for (const file of files) assert.ok(existsSync(file), `${what}：误删了 ${file}\n${log}`)
    for (const dir of [instance, build]) {
      assert.equal(lines(log, '', dir).length, 0, `${what}：记了删除\n${log}`)
      const skip = lines(log, 'skip ', dir).join('\n')
      assert.match(skip, new RegExp(`reason=unknown: .*pid=${child.pid}: [a-z/0-9]+ unreadable: permission denied`), `${what}：没有按这个进程记 skip\n${log}`)
    }
    await stop(child, 'SIGKILL')
    console.log(`通过：${what}，目录保留并记了 skip`)
  }

  // 看得到的占用：要写明是哪个进程、怎么占用的。
  const keptBy = async (what, dir, reason) => {
    const log = await patrol()
    for (const file of files.filter((f) => f.startsWith(`${dir}/`))) assert.ok(existsSync(file), `${what}：误删了 ${file}\n${log}`)
    assert.equal(lines(log, '', dir).length, 0, `${what}：记了删除\n${log}`)
    assert.match(lines(log, 'skip ', dir).join('\n'), new RegExp(`reason=${reason}$`, 'm'), `${what}：skip 的原因不对\n${log}`)
    console.log(`通过：${what}，目录保留并记了 skip`)
  }
  let links = 0 // inode 会重复使用，不能拿来起名
  const isMapped = (pid, inode) => readFileSync(`/proc/${pid}/maps`, 'utf8').split('\n').some((l) => l.split(/ +/)[4] === String(inode))
  for (const [dir, file] of [[instance, files[1]], [build, files[2]]]) {
    seed()
    const inode = statSync(file).ino
    // 环境变量里写出目录也算占用，所以只给它一个链接。
    const link = join(tmp, `link-${links++}`)
    symlinkSync(file, link)
    const child = start(helper, ['-test.run=^TestT961MappedFile$'], { cwd: '/', env: { ...env, T961_MAPPED: link }, stdio: ['pipe', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.on('data', (b) => { out += b })
    await until('映射就绪', () => out.includes('ready'))
    assert.ok(isMapped(child.pid, inode), '文件应该映射着')
    await keptBy(`mmap 着 ${file.slice(home.length)}、描述符已关`, dir, `in-use: mmap pid=${child.pid}`)
    child.stdin.write('\n')
    await until('解除映射', () => out.includes('unmap'))
    const log = await patrol()
    assert.ok(!isMapped(child.pid, inode), '解除后不该再有映射')
    assert.ok(!lines(log, 'skip ', dir).some((l) => l.includes(`pid=${child.pid}`)), `解除映射后还算在用：\n${log}`)
    await stop(child, 'SIGKILL')
  }

  // 对照：描述符开着、端口在监听。
  seed()
  const fd = openSync(files[1], 'r')
  const reader = start('sleep', ['300'], { cwd: '/', env, stdio: ['ignore', 'ignore', 'ignore', fd] })
  closeSync(fd)
  await keptBy('描述符还开着', instance, `in-use pid=${reader.pid}`)
  await stop(reader, 'SIGKILL')

  // 硬链接打开的文件，前面先扫到一个 FIFO：连续两轮都要保留。
  for (const [dir, file] of [[instance, files[1]], [build, files[2]]]) {
    seed()
    const link = join(tmp, `link-${links++}`)
    linkSync(file, link)
    const linked = openSync(link, 'r')
    const holder = start('sleep', ['300'], { cwd: '/', env, stdio: [linked, 'ignore', 'ignore'] })
    closeSync(linked)
    execFileSync('mkfifo', [join(dir, '0-pipe')])
    const old = Date.now() / 1000 - 2 * 3600
    utimesSync(build, old, old)
    for (const round of ['第一轮', '第二轮']) await keptBy(`通过硬链接开着 ${file.slice(home.length)}、目录里有 FIFO，${round}`, dir, `in-use pid=${holder.pid}`)
    await stop(holder, 'SIGKILL')
    rmSync(join(dir, '0-pipe'))
  }

  // 别的组的进程只打开目录：文件信息读不到，文件租约也查不出来。
  const group = execFileSync('id', ['-Gn'], { encoding: 'utf8' }).trim().split(' ').find((g) => g !== execFileSync('id', ['-gn'], { encoding: 'utf8' }).trim())
  if (group && existsSync('/usr/bin/sg')) {
    for (const held of [join(instance, 'data'), join(build, 'b001')]) {
      seed()
      const dirFd = openSync(held, 'r')
      const sg = start('sg', [group, '-c', 'echo $$; exec sleep 300'], { cwd: '/', env, stdio: [dirFd, 'pipe', 'inherit'], detached: true })
      closeSync(dirFd)
      let out = ''
      sg.stdout.on('data', (b) => { out += b })
      await until('别的组的进程就绪', () => out.includes('\n'))
      const pid = out.trim()
      for (const round of ['第一轮', '第二轮']) {
        for (const dir of [instance, build]) {
          await keptBy(`组 ${group} 的进程只打开着 ${held.slice(home.length)}，${round}`, dir, `unknown: .*pid=${pid}: [a-z/0-9]+ unreadable: permission denied.*`)
        }
      }
      process.kill(-sg.pid, 'SIGKILL')
      await stop(sg, 'SIGKILL')
    }
  } else {
    console.log('跳过：没有 sg 或第二个组，别的组的进程由 TestVerifyCacheOutsider 覆盖')
  }

  const listener = createServer()
  await new Promise((done) => listener.listen(0, '127.0.0.1', done))
  const listening = join(home, '.cache', 'cadora-verify', String(listener.address().port))
  mkdirSync(join(listening, 'data'), { recursive: true })
  files.push(join(listening, 'data', 'control.db'))
  writeFileSync(files.at(-1), 'x')
  await keptBy('端口还在监听', listening, 'port-in-use')
  files.pop()
  await new Promise((done) => listener.close(done))

  // 进程都退出后，记录并删除。机器上另有读不到的进程时按规则仍要保留，那时只核对不是因为上面的进程。
  seed()
  const log = await patrol()
  for (const [dir, reason] of [[instance, 'instance-ended'], [build, 'old-go-build']]) {
    const skip = lines(log, 'skip ', dir)[0]
    if (skip) {
      assert.match(skip, /reason=unknown: pid=\d+: /, log)
      for (const child of children) assert.ok(!skip.includes(`pid=${child.pid}:`), `已退出的进程还算在内：${skip}`)
      assert.ok(existsSync(dir), log)
      console.log(`注意：机器上有别的进程读不到，${dir.slice(home.length)} 保留（删除由 TestVerifyCacheReclaimsEndedInstances 覆盖）：${skip}`)
      continue
    }
    assert.match(lines(log, '', dir).join('\n'), new RegExp(`size_bytes=\\d+ reason=${reason}`), log)
    assert.ok(!existsSync(dir), `没有删掉 ${dir}`)
    console.log(`通过：没人用时记录并删除 ${dir.slice(home.length)}`)
  }
  await stop(server)
} finally {
  await Promise.all([...children].map((c) => stop(c, 'SIGKILL')))
  rmSync(tmp, { recursive: true, force: true })
}
