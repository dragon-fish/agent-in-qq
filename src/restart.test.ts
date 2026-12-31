import { afterEach, test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { parseRestartArgs, RestartController, restartSupervisor, type Supervisor } from './restart.js'

afterEach(() => mock.timers.reset())

function fixture(supervisor: Supervisor | null = 'launchd') {
  const remarks: string[] = []
  let exits = 0
  const controller = new RestartController({
    supervisor: () => supervisor,
    saveRemark: text => { remarks.push(text) },
    shutdown: () => { exits++ },
  })
  return { controller, remarks, exits: () => exits }
}

test('restart args preserve remarks and validate delay boundaries', () => {
  assert.deepEqual(parseRestartArgs('接着做'), { delaySeconds: 0, remark: '接着做' })
  assert.deepEqual(parseRestartArgs('--delay 15 交接\n下一行'), { delaySeconds: 15, remark: '交接\n下一行' })
  for (const value of ['0', '300']) assert.equal(parseRestartArgs(`--delay ${value}`).delaySeconds, Number(value))
  for (const value of ['', '-1', '1.5', 'NaN', '301']) assert.throws(() => parseRestartArgs(`--delay ${value}`.trim()))
})

test('only recognized supervisors may restart, including Windows', () => {
  assert.equal(restartSupervisor('launchd'), 'launchd')
  assert.equal(restartSupervisor('schtasks'), 'schtasks')
  assert.equal(restartSupervisor('other'), null)
})

test('refused requests have no timer, acknowledgement or remark side effects', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  for (const supervisor of [null, 'launchd'] as const) {
    const f = fixture(supervisor)
    let acks = 0
    await assert.rejects(f.controller.request(supervisor === null, 0, 'no', async () => { acks++ }))
    for (const delay of [-1, 0.5, 301, Infinity, NaN]) await assert.rejects(f.controller.request(true, delay, 'no'))
    mock.timers.tick(400_000)
    assert.equal(f.exits(), 0)
    assert.deepEqual(f.remarks, [])
    assert.equal(acks, 0)
  }
})

test('delayed restart fires exactly once and duplicate requests retain first handover and deadline', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = fixture('schtasks')
  const first = await f.controller.request(true, 15, 'first')
  mock.timers.tick(5_000)
  const duplicate = await f.controller.request(true, 0, 'second')
  assert.equal(duplicate.restartAt, first.restartAt)
  assert.equal(duplicate.alreadyScheduled, true)
  assert.deepEqual(f.remarks, [])
  mock.timers.tick(9_999)
  assert.equal(f.exits(), 0)
  mock.timers.tick(1)
  assert.equal(f.exits(), 1)
  assert.deepEqual(f.remarks, ['first'])
  mock.timers.tick(400_000)
  assert.equal(f.exits(), 1)
})

test('immediate restart waits for the acknowledgement and reserves against concurrent requests', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = fixture()
  let release!: () => void
  const first = f.controller.request(true, 0, 'first', () => new Promise<void>(resolve => { release = resolve }))
  const second = await f.controller.request(true, 0, 'second')
  assert.equal(second.alreadyScheduled, true)
  mock.timers.tick(100)
  assert.equal(f.exits(), 0)
  release()
  await first
  mock.timers.tick(1)
  assert.equal(f.exits(), 1)
  assert.deepEqual(f.remarks, ['first'])
})

test('failed acknowledgement releases the reservation without saving or exiting', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = fixture()
  await assert.rejects(f.controller.request(true, 0, 'failed', async () => { throw new Error('send failed') }))
  mock.timers.tick(1)
  assert.equal(f.exits(), 0)
  assert.deepEqual(f.remarks, [])
  assert.equal((await f.controller.request(true, 15, 'retry')).alreadyScheduled, false)
})

test('a stopped restart never fires, leaves no handover, and makes room for the next', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = fixture()
  const plan = await f.controller.request(true, 15, 'first')
  mock.timers.tick(5_000)
  assert.equal(f.controller.cancel(plan.restartAt + 1), null)
  assert.deepEqual(f.controller.cancel(plan.restartAt), { remark: 'first' })
  assert.equal(f.controller.cancel(plan.restartAt), null)
  mock.timers.tick(400_000)
  assert.equal(f.exits(), 0)
  assert.deepEqual(f.remarks, [])
  await f.controller.request(true, 15, 'second')
  mock.timers.tick(15_000)
  assert.equal(f.exits(), 1)
  assert.deepEqual(f.remarks, ['second'])
})

test('stopping while the announcement is still being sent also counts', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = fixture()
  await assert.rejects(f.controller.request(true, 15, 'x', async plan => { f.controller.cancel(plan.restartAt) }))
  mock.timers.tick(400_000)
  assert.equal(f.exits(), 0)
})

test('a restart under way can no longer be stopped', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = fixture()
  const plan = await f.controller.request(true, 1, 'x')
  mock.timers.tick(1_000)
  assert.equal(f.controller.cancel(plan.restartAt), null)
})
