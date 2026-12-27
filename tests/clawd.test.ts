import { expect, mock, test } from 'claude-code/testing'

const CLAY = '#D77757'
const HEART = '#E5647A'
const PROPS = { maxColumns: 30, floatRows: 30, floatColumns: 90, isWorking: false, view: {} } as const
const BESIDE = { plugin: 'clawd-pet', surface: 'desktop', component: 'BesidePrompt', props: PROPS } as const
const SETTINGS = {
  plugin: 'clawd-pet',
  surface: 'desktop',
  component: 'Pane',
  requestId: 'clawd-settings',
  props: { title: 'Clawd 설정', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const
const TURN = { answer: 'ok', durationMs: 10, isAborted: false, turnId: 't', reason: 'answer' } as const

type Row = { props: { height: number }; children?: { props: { backgroundColor?: string } }[] }
type Told = {
  activity: string
  cue: { kind: string; seq: number }
  settings: Record<string, unknown>
  seat: string
  place: { from: string; right: number; up: number }
  isHeld: boolean
}
type Ui = { findAll: (query: { type: string }) => Promise<{ key: string | undefined; props: Record<string, unknown> }[]> }

/** What the bubble is told to say, or undefined while there is none. */
async function said(ui: Ui): Promise<string | undefined> {
  const bubble = (await ui.findAll({ type: 'Client' })).find(client => client.key === 'bubble')

  return (bubble?.props.props as { text: string } | undefined)?.text
}

/** Rows of nothing above his head: fewer, the higher he is. */
function headroom(tree: unknown): number {
  let rows = 0
  for (const row of (tree as { children: Row[] }).children) {
    if (row.children?.some(run => run.props.backgroundColor === CLAY)) return rows
    rows += row.props.height
  }

  return rows
}

/** What his drawing is told, or undefined while he is not there. */
async function toldTo(ui: { find: (query: { type: string }) => Promise<{ props: Record<string, unknown> } | undefined> }) {
  return (await ui.find({ type: 'Client' }))?.props.props as Told | undefined
}

/** `/clawd`, with whatever comes after it. */
const command = (args: string) =>
  ({ command: 'clawd', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as never

test('he comes up beside the message box, or on top of it where there is no room', async ($, on) => {
  mock.clock(on)
  mock.store(on)

  for (const [maxColumns, width] of [[30, 26], [20, 20], [5, 14]] as const) {
    const ui = await $.ui.mount({ ...BESIDE, props: { ...PROPS, maxColumns } })
    expect((await ui.find({ type: 'Client' }))?.props.width).toBe(width)
    // His greeting is a different one each time: wait it out, with nobody looking so that he starts nothing else.
    await ui.setWindowFocused(false)
    await ui.advance(8000)
    const standing = headroom(await ui.drawn({ in: 'clawd' }))
    expect(standing > 3.2 && standing < 3.7).toBe(true)
    await ui.unmount()
  }
})

test('he jumps for joy when a turn is done, and not for a subagent', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount(BESIDE)
  await ui.setWindowFocused(false)
  await ui.advance(8000)

  const highest = async () => {
    let least = 9
    for (let i = 0; i < 18; i++) {
      await ui.advance(40)
      least = Math.min(least, headroom(await ui.drawn({ in: 'clawd' })))
    }

    return least
  }

  await $.turn.complete({ ...TURN, agentId: 'a1' })
  const calm = await highest()
  await $.turn.complete(TURN)
  const glad = await highest()
  expect(calm > 3).toBe(true)
  expect(glad < 2.9).toBe(true)
  await ui.unmount()
})

test('a pat gives a heart', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  const ui = await $.ui.mount(BESIDE)
  await ui.advance(3000)
  await ui.pointer({ type: 'down', x: 7, y: 5, button: 'left', in: 'clawd' })
  await ui.pointer({ type: 'up', x: 7, y: 5, in: 'clawd' })
  await ui.advance(400)
  const boxes = await ui.findAll({ type: 'Box', in: 'clawd' })
  expect(boxes.some(box => box.props.backgroundColor === HEART)).toBe(true)
  await ui.unmount()
})

test('he does the work that goes with each tool, and winces when one fails', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  let now: () => Promise<Told | undefined> = async () => undefined
  let during: string | undefined
  on('tool.call', async (_, e) => {
    during = (await now())?.activity

    return e.tool === 'NotebookEdit' ? { result: 'no', isError: true } : { result: {} }
  })
  const ui = await $.ui.mount(BESIDE)
  now = () => toldTo(ui)

  for (const [tool, activity] of [['Read', 'searching'], ['Edit', 'typing'], ['Write', 'typing'], ['Bash', 'running'], ['Agent', 'running']] as const) {
    await $.tool.call({ tool, command: 'x', file_path: '/x' } as never)
    expect(during).toBe(activity)
  }
  // What he was at stays up for a moment, and then he is thinking again.
  await clock.advance(1000)
  expect((await toldTo(ui))?.activity).toBe('running')
  await clock.advance(500)
  expect((await toldTo(ui))?.activity).toBe('thinking')

  expect((await toldTo(ui))?.cue.seq).toBe(0)
  await $.tool.call({ tool: 'NotebookEdit' } as never)
  expect((await toldTo(ui))?.cue).toEqual({ kind: 'oops', seq: 1 })
  await ui.unmount()
})

test('/clawd sends him away and calls him back', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(BESIDE)
  expect(await toldTo(ui)).toBeDefined()
  await $.command.run(command(''))
  expect(await toldTo(ui)).toBeUndefined()
  await $.command.run(command(''))
  expect(await toldTo(ui)).toBeDefined()
  await ui.unmount()
})

test('the settings: a level, the switches, and all of it remembered', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const start = () => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await start()
  expect((await $.command.run(command('설정'))).text).toMatch(/열었어요/)

  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...SETTINGS, surface })
    expect(await pane.findAll({ type: 'Button' })).toHaveLength(16)
    await pane.unmount()
  }

  const ui = await $.ui.mount(BESIDE)
  const pane = await $.ui.mount(SETTINGS)
  await pane.press({ key: 'energy-calm' })
  await pane.press({ key: 'roams' })
  expect((await toldTo(ui))?.settings).toMatchObject({ energy: 'calm', roams: false, plays: true })
  expect((await pane.find({ key: 'roams' }))?.props.label).toBe('꺼짐')

  // A session that starts later finds them as they were left.
  await start()
  expect((await toldTo(ui))?.settings).toMatchObject({ energy: 'calm', roams: false })

  await $.command.run(command('신나게'))
  expect((await toldTo(ui))?.settings).toMatchObject({ energy: 'wild', roams: false })
  await pane.press({ key: 'reset' })
  expect((await toldTo(ui))?.settings).toMatchObject({ energy: 'normal', roams: true })
  await pane.press({ key: 'hide' })
  expect(await toldTo(ui)).toBeUndefined()
  await pane.unmount()
  await ui.unmount()
})

test('saved settings that make no sense are passed over', async ($, on) => {
  mock.clock(on)
  mock.store(on, { settings: { energy: 'berserk', roams: 'no', plays: false }, isHidden: 'maybe' })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(BESIDE)
  expect((await toldTo(ui))?.settings).toMatchObject({ energy: 'normal', roams: true, plays: false })
  await ui.unmount()
})

// ---- Moved by hand.

test('dragged off his spot he hangs from the pointer, stays where he is let go, and remembers it', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const start = () => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await start()
  const ui = await $.ui.mount(BESIDE)
  await ui.setWindowFocused(false)
  await ui.advance(8000)
  expect((await toldTo(ui))?.seat).toBe('floor')

  // Taken by the middle and pulled 40 cells left and 12 up; the pointer is told in cells of his patch.
  await ui.pointer({ type: 'down', x: 7, y: 4, button: 'left', in: 'clawd' })
  await ui.pointer({ type: 'move', x: -33, y: -8, button: 'left', in: 'clawd' })
  const held = await toldTo(ui)
  expect(held).toMatchObject({ isHeld: true, seat: 'free' })
  expect(Math.round(held!.place.up)).toBe(12)
  // Home was the patch 26 wide right of the message box: its 7th cell is 7 to the right, now 33 to the left.
  expect(Math.abs(held!.place.right - 26) <= 1).toBe(true)

  await ui.pointer({ type: 'up', x: 7, y: 4, in: 'clawd' })
  const free = await toldTo(ui)
  expect(free).toMatchObject({ isHeld: false, seat: 'free', place: held!.place })

  await start()
  expect((await toldTo(ui))?.place).toEqual(held!.place)
  await $.command.run(command('제자리'))
  expect((await toldTo(ui))?.seat).toBe('floor')
  await ui.unmount()
})

test('let go near the message box he drops onto it, and low beside it he is home', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  const ui = await $.ui.mount(BESIDE)
  await ui.setWindowFocused(false)
  await ui.advance(8000)
  const carry = async (x: number, y: number) => {
    await ui.pointer({ type: 'down', x: 7, y: 4, button: 'left', in: 'clawd' })
    await ui.pointer({ type: 'move', x: 7 + x, y: 4 + y, button: 'left', in: 'clawd' })
    await ui.pointer({ type: 'up', x: 7, y: 4, in: 'clawd' })
    await ui.advance(4000)
  }

  await carry(-40, -6)
  expect(await toldTo(ui)).toMatchObject({ seat: 'ledge', place: { from: 'edge', up: 0 } })
  await carry(0, -10)
  expect((await toldTo(ui))?.seat).toBe('free')
  await carry(45, 30)
  expect((await toldTo(ui))?.seat).toBe('floor')
  await ui.unmount()
})

test('a click is still a pat, and a shaky hand does not pick him up', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  const ui = await $.ui.mount(BESIDE)
  await ui.setWindowFocused(false)
  await ui.advance(8000)
  await ui.pointer({ type: 'down', x: 7, y: 4, button: 'left', in: 'clawd' })
  await ui.pointer({ type: 'move', x: 8, y: 4, button: 'left', in: 'clawd' })
  expect((await toldTo(ui))?.isHeld).toBe(false)
  await ui.pointer({ type: 'up', x: 8, y: 4, in: 'clawd' })
  await ui.advance(400)
  expect((await ui.findAll({ type: 'Box', in: 'clawd' })).some(box => box.props.backgroundColor === HEART)).toBe(true)
  await ui.unmount()
})

// ---- What he says.

const PLAN = 'mcp__ccd_turn__update_plan'
const items = (...contents: string[]) => contents.map((content, i) => ({ content, status: i === 0 ? 'in_progress' : 'pending' }))

test('he tells the plan step by step, what takes long, and the gist of the answer', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  let finish: (() => void) | undefined
  on('tool.call', async (_, e) => {
    if (e.tool === 'Bash') await new Promise<void>(resolve => (finish = resolve))

    return { result: {} }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount(BESIDE)

  await $.turn.start({ text: 'x', turnId: 't' })
  await $.tool.call({ tool: PLAN, intro: '로그인 오류를 고칠게요.', items: items('원인 찾기', '고치기', '시험하기') })
  expect(await said(ui)).toBe('로그인 오류를 고칠게요.')
  await $.tool.call({ tool: PLAN, advance: true })
  expect(await said(ui)).toBe('2/3 고치기')
  await $.tool.call({ tool: PLAN, done: [2], start: 3 })
  expect(await said(ui)).toBe('3/3 시험하기')

  const long = $.tool.call({ tool: 'Bash', command: 'npm test', description: '전체 시험 돌리기' })
  await clock.advance(60_000)
  expect(await said(ui)).toBe('“전체 시험 돌리기” 1분째 걸리고 있어요.')
  finish?.()
  await long

  await $.turn.complete({ ...TURN, durationMs: 250_000, answer: '## 결과\n\n**로그인 오류**를 고쳤어요. 원인은 두 가지예요.' })
  expect(await said(ui)).toBe('다 했어요! (4분) 로그인 오류를 고쳤어요.')
  await $.turn.complete({ ...TURN, answer: '`login.ts`를 고쳤어요. 확인했어요.\n\n배포도 할까요?' })
  expect(await said(ui)).toBe('물어볼 게 있어요. 배포도 할까요?')
  await $.turn.start({ text: 'x', turnId: 'u' })
  expect(await said(ui)).toBeUndefined()
  await ui.unmount()
})

test('the usage limits, once at each step', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-27T00:00:00Z') })
  mock.store(on)
  let percentUsed = 79
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'seven_day', percentUsed, resetsAt: '2026-12-29T04:00:00.000Z' }] } }) as never)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount(BESIDE)
  const after = async (percent: number) => {
    percentUsed = percent
    await $.turn.complete({ ...TURN, durationMs: 30_000, answer: '했어요.' })

    return said(ui)
  }

  expect(await after(79)).toBe('다 했어요! 했어요.')
  expect(await after(93.4)).toBe('다 했어요! 했어요. 주간 한도를 93% 썼어요. 2일 4시간 뒤에 다시 차요.')
  expect(await after(94)).toBe('다 했어요! 했어요.')
  expect(await after(95)).toMatch(/95% 썼어요/)
  await ui.unmount()
})

test('just talking, with nothing done, he leaves the answer to speak for itself', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount(BESIDE)
  await $.turn.complete({ ...TURN, answer: '안녕하세요! 무엇을 도와드릴까요?' })
  expect(await said(ui)).toBeUndefined()
  await ui.unmount()
})

test('in a narrow gap a long bubble moves up over the message box, and stays in the window', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  for (const maxColumns of [14, 60, 0]) {
    const ui = await $.ui.mount({ ...BESIDE, props: { ...BESIDE.props, maxColumns } })
    await $.turn.complete({ ...TURN, durationMs: 30_000, answer: '로그인이 가끔 풀리던 오류를 고치고 시험까지 마쳤어요.' })
    const bubble = (await ui.findAll({ type: 'Client' })).find(client => client.key === 'bubble')
    const { tail, width } = bubble!.props.props as { tail: number; width: number }
    const above = (await ui.findAll({ type: 'Box' })).filter(box => box.props.anchor === 'above')
    expect(width).toBe(32)
    expect(tail >= 3 && tail <= 29).toBe(true)
    // Its own place above the box in the narrow gap, over his head beside it, and with him on the ledge.
    expect(above.map(box => box.props.width)).toEqual(maxColumns === 14 ? [32] : maxColumns === 60 ? [] : [14])
    await ui.unmount()
  }
})

test('news from other sessions, the most urgent first, and none of it twice', async ($, on) => {
  const now = Date.parse('2026-12-27T00:00:00Z')
  const clock = mock.clock(on, { now })
  mock.store(on, {
    'session:a': { name: 'shop', state: 'done', at: now + 1000, ms: 200_000 },
    'session:b': { name: 'my-app', state: 'waiting', at: now + 1000, ms: 0 },
    'session:c': { name: 'blog', state: 'done', at: now + 1000, ms: 900 },
    'session:old': { name: 'old', state: 'failed', at: now - 90_000_000, ms: 0 },
  })
  const ui = await $.ui.mount(BESIDE)
  await ui.advance(3200)
  await clock.advance(6000)
  expect(await said(ui)).toBe('my-app에서 확인을 기다려요.')
  await ui.pointer({ type: 'down', x: 3, y: 0, button: 'left', in: 'bubble' })
  expect(await said(ui)).toBeUndefined()
  await clock.advance(12_000)
  expect(await said(ui)).toBeUndefined()
  await ui.unmount()
})

test('the bubble is written out, waits while nobody is looking, and goes once it has been read', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount(BESIDE)
  await ui.setWindowFocused(false)
  await $.turn.complete({ ...TURN, durationMs: 30_000, answer: '로그인 오류를 고쳤어요.' })
  const written = async () => (await ui.find({ type: 'Text', in: 'bubble' }))?.text ?? ''
  await ui.advance(200)
  expect('다 했어요! 로그인 오류를 고쳤어요.'.startsWith((await written()).trim()) && (await written()).length < 12).toBe(true)
  await ui.advance(60_000)
  expect(await written()).toBe('다 했어요! 로그인 오류를 고쳤어요.')
  await ui.setWindowFocused(true)
  await ui.advance(20_000)
  expect(await said(ui)).toBeUndefined()
  await ui.unmount()
})

test('told to keep quiet he does, and told to keep to what matters he leaves out the steps', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount(BESIDE)
  const pane = await $.ui.mount(SETTINGS)
  await pane.press({ key: 'briefs-important' })
  await $.tool.call({ tool: PLAN, items: items('원인 찾기') })
  expect(await said(ui)).toBeUndefined()
  await $.turn.complete({ ...TURN, durationMs: 30_000, answer: '고쳤어요.' })
  expect(await said(ui)).toBe('다 했어요! 고쳤어요.')
  await pane.press({ key: 'briefs-off' })
  await $.turn.complete({ ...TURN, durationMs: 90_000, answer: '또 고쳤어요.' })
  expect(await said(ui)).toBe('다 했어요! 고쳤어요.')
  await pane.unmount()
  await ui.unmount()
})
