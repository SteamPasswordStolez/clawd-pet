// Tells Clawd what the session is doing, finds him a place, keeps what the person has
// chosen for him, and gives him something to say.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Activity, Briefs, Cue, Energy, Occasions, Settings, Spot } from '../types'
import { cellsOf, gistOf, planAfter, questionOf, shorten, spanOf, stepWords } from './briefing'
import type { Step } from './briefing'

// The patch that clawd.ts draws him on, in cells: he needs the first of these to stand,
// and beside the message box he gets more to run about on where the window has it.
const COLUMNS = { least: 14, most: 26 }
const ROWS = 6
/** About how tall the message box is, with the row under it. */
const PROMPT_ROWS = 6
/** How far above his feet the bubble hangs: clear of his head. */
const BUBBLE_UP = 3.2
const BUBBLE_COLUMNS = 32
const PANE = 'clawd-settings'

// Many tools are over in a blink, so what he is doing stays up a little longer.
const LINGER_MS = 1400
// The app gives a drawing two seconds to appear, which it can miss while a long session
// opens. He tries again after each of these, and then at the last of them.
const COMEBACK_MS = [3_000, 10_000, 30_000, 120_000, 600_000]

const LOOKS_THINGS_UP = /read|grep|glob|search|fetch|find|list/i
const CHANGES_FILES = /edit|write/i
const activityOf = (tool: string): Activity =>
  LOOKS_THINGS_UP.test(tool) ? 'searching' : CHANGES_FILES.test(tool) ? 'typing' : 'running'

const ENDINGS = {
  answer: 'done',
  aborted: 'startled',
  refusal: 'sad',
  error: 'sad',
} as const

const LEVELS: readonly { energy: Energy; label: string; says: string }[] = [
  { energy: 'still', label: '가만히', says: '움직이지 않고, 상황에 맞는 자세만 잡아요.' },
  { energy: 'calm', label: '얌전히', says: '제자리에서 가끔, 작은 동작만 해요.' },
  { energy: 'normal', label: '보통', says: '얌전한 동작과 신나는 동작을 섞어서 해요.' },
  { energy: 'lively', label: '활발히', says: '자주 움직이고, 신나는 동작을 더 많이 해요.' },
  { energy: 'wild', label: '신나게', says: '거의 쉬지 않고 놀아요.' },
]
const SWITCHES: readonly { key: keyof Occasions; label: string; says: string }[] = [
  { key: 'plays', label: '심심할 때 놀기', says: '끄면 아무 일도 없을 때 가만히 서 있어요.' },
  { key: 'works', label: '일할 때 움직이기', says: '끄면 일하는 자세만 잡고 있어요.' },
  { key: 'reacts', label: '완료와 실패에 반응하기', says: '만세, 철퍼덕, 인사 같은 동작이에요.' },
  { key: 'follows', label: '마우스에 반응하기', says: '따라오기와 쓰다듬기예요.' },
  { key: 'roams', label: '돌아다니기', says: '뛰어다니기, 구르기처럼 자리를 옮기는 동작이에요.' },
]
const TALK: readonly { briefs: Briefs; label: string; says: string }[] = [
  { briefs: 'off', label: '끄기', says: '말풍선을 띄우지 않아요.' },
  { briefs: 'important', label: '중요한 것만', says: '완료, 질문, 실패, 다른 세션 소식, 사용 한도를 알려요.' },
  { briefs: 'detailed', label: '자세히', says: '진행 단계와 오래 걸리는 작업까지 알려요.' },
]
const DEFAULTS: Settings = { energy: 'normal', briefs: 'detailed', plays: true, works: true, reacts: true, follows: true, roams: true }

const scene = atom({ plugin: 'clawd-pet', key: 'scene' } as const, {
  activity: 'thinking',
  cue: { kind: 'done', seq: 0 },
})
const isHidden = atom({ plugin: 'clawd-pet', key: 'isHidden' } as const, false)
const settings = atom({ plugin: 'clawd-pet', key: 'settings' } as const, DEFAULTS)
/** His drawing failed; he stays away until the next try. */
const isUnwell = atom({ plugin: 'clawd-pet', key: 'isUnwell' } as const, false)

/** Where the person has put him; null at home, beside the message box or on top of it. */
const spot = atom({ plugin: 'clawd-pet', key: 'spot' } as const, null)
const isHeld = atom({ plugin: 'clawd-pet', key: 'isHeld' } as const, false)
const saying = atom({ plugin: 'clawd-pet', key: 'saying' } as const, { text: '', seq: 0, until: 0 })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

const turnTo = ($: EngineInterface, activity: Activity) =>
  update($, scene, now => ({ ...now, activity }))
const react = ($: EngineInterface, kind: Cue['kind']) =>
  update($, scene, now => ({ ...now, cue: { kind, seq: now.cue.seq + 1 } }))

/** The saved settings, as far as they make sense: the file may hold anything. */
function settingsFrom(saved: unknown): Settings {
  const found: Partial<Record<keyof Settings, unknown>> = isRecord(saved) ? saved : {}
  const next = { ...DEFAULTS }

  next.energy = LEVELS.find(level => level.energy === found.energy)?.energy ?? next.energy
  next.briefs = TALK.find(one => one.briefs === found.briefs)?.briefs ?? next.briefs
  for (const { key } of SWITCHES) {
    const value = found[key]
    if (typeof value === 'boolean') next[key] = value
  }

  return next
}

/** What the person chose, in this session or in another. */
async function recall($: EngineInterface): Promise<void> {
  const wasHidden = (await $.store.get('isHidden')) === true
  const saved = settingsFrom(await $.store.get('settings'))
  await update($, isHidden, () => wasHidden)
  const kept = spotFrom(await $.store.get('spot'))
  await update($, settings, () => saved)
  await update($, spot, () => kept)
}

async function choose($: EngineInterface, change: Partial<Settings>): Promise<void> {
  await $.store.set('settings', await update($, settings, now => ({ ...now, ...change })))
}

/** How often in a row his drawing has failed. */
let failures = 0

async function toggleHidden($: EngineInterface): Promise<boolean> {
  const isAway = await update($, isHidden, hidden => !hidden)
  await $.store.set('isHidden', isAway)
  if (!isAway) {
    // Called back, he gets a fresh start, and at home, where he is sure to be seen.
    failures = 0
    await put($, null)
    await update($, isUnwell, () => false)
  }

  return isAway
}

// ---- Where he is.

function spotFrom(saved: unknown): Spot | null {
  if (!isRecord(saved)) return null
  const { from, right, up } = saved

  return (from === 'edge' || from === 'foot') && isNumber(right) && isNumber(up) ? { from, right, up } : null
}

type Room = { maxColumns: number; floatRows: number; floatColumns: number }

/** The same spot, as far as the window has room for it now. */
const within = ({ from, right, up }: Spot, { floatColumns, floatRows, maxColumns }: Room): Spot => ({
  from,
  right: clamp(right, -maxColumns, Math.max(1, floatColumns - maxColumns - COLUMNS.least)),
  up: clamp(up, 0, Math.max(0, floatRows - ROWS + (from === 'foot' ? PROMPT_ROWS : 0))),
})

/** Where he ends up once he is let go: near the message box he drops onto it, and low beside it he is home. */
function landing(at: Spot, room: Room): Spot | null {
  // He stands in the middle of his patch: beside the message box once none of him is over it.
  const isBeside = room.maxColumns >= COLUMNS.least && at.right <= -11
  if (isBeside) return at.up < 2 ? null : at

  const isLow = at.up < (at.from === 'foot' ? PROMPT_ROWS + 2 : 2)

  return isLow ? { from: 'edge', right: at.right, up: 0 } : at
}

async function put($: EngineInterface, at: Spot | null): Promise<void> {
  await update($, spot, () => at)
  await $.store.set('spot', at)
}

// ---- What he says.

/** How long each kind of thing is still worth saying to somebody who was not looking. */
const NEWS_MS = { step: 60_000, elsewhere: 300_000, result: 43_200_000 }

async function say($: EngineInterface, text: string, rank: 'important' | 'detailed', newsMs: number): Promise<void> {
  const { briefs } = await read($, settings)
  if (text === '' || briefs === 'off' || (rank === 'detailed' && briefs !== 'detailed')) return

  const until = (await $.clock.now()) + newsMs
  await update($, saying, now => ({ text, seq: now.seq + 1, until }))
}

const hush = ($: EngineInterface) => update($, saying, now => ({ ...now, text: '' }))

const LIMITS: Record<string, string> = { five_hour: '5시간 한도', seven_day: '주간 한도', spend_limit: '지출 한도' }
const LIMIT_STEPS = [80, 90, 95]

/** A word about the usage limits, once at each step, whichever session gets there first. */
async function limitWords($: EngineInterface): Promise<string> {
  const usage = await $.session.usage().catch(() => undefined)
  const saved = await $.store.get('warned')
  const warned = isRecord(saved) ? saved : {}

  for (const { kind, percentUsed, resetsAt = '' } of usage?.rateLimits ?? []) {
    const name = LIMITS[kind]
    const step = LIMIT_STEPS.filter(one => percentUsed >= one).at(-1)
    // The time wavers by a moment around the hour.
    const reset = Date.parse(resetsAt)
    const mark = `${Math.round(reset / 3_600_000)} ${step}`
    if (!name || step === undefined || warned[kind] === mark) continue

    await $.store.set('warned', { ...warned, [kind]: mark })
    const left = reset - (await $.clock.now())

    return `${name}를 ${Math.floor(percentUsed)}% 썼어요.${left > 0 ? ` ${spanOf(left)} 뒤에 다시 차요.` : ''}`
  }

  return ''
}

/** What a session leaves in the store for the others to read. */
type News = { name: string; state: 'busy' | 'waiting' | 'done' | 'failed'; at: number; ms: number }

const URGENCY = ['waiting', 'failed', 'done'] as const
const SESSION = 'session:'
const DAY_MS = 86_400_000

function newsFrom(saved: unknown): News | undefined {
  if (!isRecord(saved)) return undefined
  const { name, state, at, ms } = saved
  const isKnown = state === 'busy' || state === 'waiting' || state === 'done' || state === 'failed'

  return typeof name === 'string' && isKnown && isNumber(at) && isNumber(ms) ? { name, state, at, ms } : undefined
}

const newsWords = ({ name, state, ms }: News): string =>
  state === 'waiting' ? `${name}에서 확인을 기다려요.` : state === 'failed' ? `${name}: 문제가 생겨서 멈췄어요.` : `${name}: 다 했어요. (${spanOf(ms)})`

/** The folder a session works in; one the app made for it has no name worth saying. */
function nameFrom(root: string): string {
  const name = root.split(/[\\/]/).filter(Boolean).at(-1) ?? ''

  return name === '' || name.startsWith('scratch-') ? '다른 세션' : name
}

// What this copy of the module knows about its own session, and has heard from the others.
let me: { id: string; name: string } | undefined
let plan: readonly Step[] = []
const heard = new Map<string, number>()

async function report($: EngineInterface, state: News['state'], ms = 0): Promise<void> {
  if (!me) return
  const news: News = { name: me.name, state, at: await $.clock.now(), ms }
  await $.store.set(SESSION + me.id, news)
}

/** Reads what the other sessions have left, and passes on the most urgent of it. */
async function listen($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const fresh: News[] = []

  for (const key of await $.store.keys()) {
    if (!key.startsWith(SESSION) || key === SESSION + me?.id) continue
    const news = newsFrom(await $.store.get(key))
    if (!news || now - news.at > DAY_MS) {
      await $.store.delete(key)
      continue
    }
    // Somebody may be answering it this very moment.
    if (news.state === 'waiting' && now - news.at < 5_000) continue
    const isNew = heard.get(key) !== news.at && now - news.at < NEWS_MS.elsewhere
    heard.set(key, news.at)
    if (isNew && (news.state === 'waiting' || news.state === 'failed' || (news.state === 'done' && news.ms >= LONG_MS))) fresh.push(news)
  }

  const [first] = URGENCY.flatMap(state => fresh.filter(news => news.state === state))
  if (first) await say($, newsWords(first), 'important', NEWS_MS.elsewhere)
}

async function followPlan($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<void> {
  const after = planAfter(plan, tool, input)
  if (!after) return
  const before = stepWords(plan)
  const step = stepWords(after)
  plan = after
  if (typeof input.intro === 'string' && input.intro !== '') await say($, shorten(input.intro, 64), 'detailed', NEWS_MS.step)
  else if (step && step !== before) await say($, step, 'detailed', NEWS_MS.step)
}

/** Long enough for somebody to have looked away. */
const LONG_MS = 20_000

type Ending = { reason: keyof typeof ENDINGS; answer: string; durationMs: number }

async function sumUp($: EngineInterface, { answer, durationMs: ms, reason }: Ending, hasWorked: boolean): Promise<unknown> {
  await report($, reason === 'error' || reason === 'refusal' ? 'failed' : 'done', reason === 'aborted' ? 0 : ms)
  if (reason === 'aborted') return hush($)
  if (reason !== 'answer') return say($, '문제가 생겨서 멈췄어요.', 'important', NEWS_MS.result)

  const limit = await limitWords($)
  // Just talking: the answer is there to read, with nothing done to tell of.
  if (!hasWorked && ms < LONG_MS) return say($, limit, 'important', NEWS_MS.result)

  const question = questionOf(answer)
  const took = ms >= 60_000 ? ` (${spanOf(ms)})` : ''
  const words = question ? `물어볼 게 있어요. ${question}` : `다 했어요!${took} ${gistOf(answer)}`

  return say($, `${words} ${limit}`.trim(), question || limit || ms >= LONG_MS ? 'important' : 'detailed', NEWS_MS.result)
}

export const register: Register = on => {
  let running = 0
  let rest: Timer | undefined
  let room: Room | undefined
  let hasWorked = false
  let hasWinced = false
  let listening: Timer | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'clawd',
      description: 'Clawd를 부르거나 숨겨요. "/clawd 설정"으로 얼마나 움직일지 정해요',
      argumentHint: '[설정 | 제자리]',
      immediate: true,
    })
    await update($, isUnwell, () => false)
    await update($, isHeld, () => false)
    await recall($)
    const id = await $.session.id().catch(() => undefined)
    if (id) me = { id, name: nameFrom(await $.session.root().catch(() => '')) }

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (me) await $.store.delete(SESSION + me.id)

    return next(e)
  })

  on('session.state', async ($, e, next) => {
    if (e.status !== 'idle') await report($, e.status)

    return next(e)
  })

  on('command.run', { command: 'clawd' }, async ($, e) => {
    const wish = e.args.trim()
    const level = LEVELS.find(one => one.label === wish || one.energy === wish)

    if (level) {
      await choose($, { energy: level.energy })

      return { text: `Clawd 동작: ${level.label}. ${level.says}`, isTextDisplayOnly: true }
    }
    if (/^(환경 ?)?설정$|^(settings?|config)$/i.test(wish)) {
      const { isPlaced } = await $.ui.open({ id: PANE, title: 'Clawd 설정' })
      const words = LEVELS.map(one => one.label).join(', ')

      return {
        text: isPlaced ? 'Clawd 설정을 열었어요.' : `여기서는 설정 창을 열 수 없어요. "/clawd 얌전히"처럼 입력하세요. (${words})`,
        isTextDisplayOnly: true,
      }
    }

    if (wish === '제자리' || wish === 'home') {
      await put($, null)

      return { text: 'Clawd가 제자리로 돌아갔어요.', isTextDisplayOnly: true }
    }

    const isAway = await toggleHidden($)

    return {
      text: isAway ? 'Clawd가 쉬러 갔어요. /clawd로 다시 부를 수 있어요.' : 'Clawd가 왔어요! 얼마나 움직일지는 "/clawd 설정"에서 정할 수 있어요.',
      isTextDisplayOnly: true,
    }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      running = 0
      plan = []
      hasWorked = false
      hasWinced = false
      await turnTo($, 'thinking')
      await hush($)
      // Another session may have changed his settings in the meantime.
      await recall($)
    }

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    const isMain = e.agentId === undefined
    const what = typeof input.description === 'string' ? `“${shorten(input.description, 32)}”` : '지금 하는 일이'

    running += 1
    rest?.cancel()
    await turnTo($, activityOf(e.tool))
    if (isMain) await followPlan($, e.tool, input)
    hasWorked ||= isMain
    const watches = (isMain ? [60_000, 300_000] : []).map(ms =>
      $.clock.after(ms, () => void say($, `${what} ${spanOf(ms)}째 걸리고 있어요.`, 'detailed', NEWS_MS.step)),
    )

    try {
      const ran = await next(e)
      if (ran.isError === true) {
        await react($, 'oops')
        // Once a turn is enough: failing on the way is part of the work.
        if (isMain && !hasWinced) await say($, '방금 하나가 실패했어요.', 'detailed', NEWS_MS.step)
        hasWinced ||= isMain
      }

      return ran
    } finally {
      for (const watch of watches) watch.cancel()
      running = Math.max(0, running - 1)
      if (running === 0) {
        rest = $.clock.after(LINGER_MS, () => void turnTo($, 'thinking'))
      }
    }
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await react($, ENDINGS[e.reason])
      await sumUp($, e, hasWorked)
    }

    return next(e)
  })

  on('ui.fault', async ($, e, next) => {
    const wait = COMEBACK_MS[Math.min(failures, COMEBACK_MS.length - 1)]!
    failures += 1
    $.ui.log(`drawing failed (${e.phase}: ${e.reason}); trying again in ${wait / 1000} s`, { to: 'debug' })
    await update($, isUnwell, () => true)
    $.clock.after(wait, () => void update($, isUnwell, () => false))

    return next(e)
  })

  on('ui.message', async ($, e, next) => {
    const data = isRecord(e.data) ? e.data : {}
    const at = await read($, spot)

    switch (data.kind) {
      // Up and well for a few seconds: whatever went wrong is over, and nobody is holding a new drawing.
      case 'up':
        failures = 0
        await update($, isHeld, () => false)
        listening ??= $.clock.every(6_000, () => void listen($))
        break
      case 'move': {
        const to = spotFrom(data)
        if (!to || !room) break
        const reachable = within(to, room)
        await update($, spot, () => reachable)
        if (!(await read($, isHeld))) await update($, isHeld, () => true)
        break
      }
      case 'drop':
        await put($, at && room ? landing(at, room) : at)
        await update($, isHeld, () => false)
        break
      case 'buried':
        if (at) await put($, { from: 'edge', right: at.right, up: 0 })
        break
      case 'read':
        await update($, saying, now => (now.seq === data.seq ? { ...now, text: '' } : now))
    }

    return next(e)
  })

  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    // Only the desktop app draws boxes fine enough for him.
    if (e.surface !== 'desktop' || (await read($, isHidden)) || (await read($, isUnwell))) return next(e)

    const { Box, Client } = $.ui.resolve(e)
    const { activity, cue } = await read($, scene)
    const chosen = await read($, settings)
    const said = await read($, saying)
    const isInHand = await read($, isHeld)
    const { floatColumns, floatRows, isWorking, maxColumns } = e.props
    // In a window too low for him to stand anywhere else he is at home.
    const kept = floatRows < ROWS ? null : await read($, spot)
    room = { floatColumns, floatRows, maxColumns }

    const isBeside = maxColumns >= COLUMNS.least
    const seat = kept ? (kept.from === 'edge' && kept.up === 0 && !isInHand ? 'ledge' : 'free') : isBeside ? 'floor' : 'ledge'
    const columns = seat === 'floor' ? Math.min(maxColumns, COLUMNS.most) : COLUMNS.least
    const place: Spot = kept
      ? within(kept, room)
      : isBeside
        ? { from: 'foot', right: -columns, up: 0 }
        : { from: 'edge', right: 1, up: 0 }

    if (seat !== 'floor' && floatRows < ROWS) return next(e)

    const isTalking = said.text !== '' && !isInHand && (await $.clock.now()) < said.until
    const clawd = (
      <Client
        key="clawd"
        module="./clawd.ts"
        width={columns}
        height={ROWS}
        props={{ activity, cue, columns, isBusy: isWorking, isHeld: isInHand, place, saying: isTalking ? said.seq : 0, seat, settings: chosen }}
      />
    )

    // The bubble hangs over his head, within the window. Beside the message box that takes a gap
    // wide enough for it; from a narrower one it moves up, clear of the box.
    const width = Math.min(cellsOf(said.text) + 4, BUBBLE_COLUMNS)
    const isInGap = seat === 'floor' && width < maxColumns
    const paneRight = place.right + maxColumns
    const right = clamp((columns - width) / 2, 0.5 - paneRight, isInGap ? columns - width : floatColumns - 0.5 - width - paneRight)
    const tail = clamp(width - columns / 2 + right, 3, width - 3)
    const bubble = isTalking && (
      <Client key="bubble" module="./bubble.ts" width={width} props={{ seq: said.seq, tail, text: said.text, width }} />
    )
    const overHead = bubble && (
      <Box position="absolute" right={right} bottom={BUBBLE_UP} width={width}>
        {bubble}
      </Box>
    )

    if (seat === 'floor') {
      return (
        <Box width={columns} height={1}>
          <Box position="absolute" left={0} bottom={0} width={columns} height={ROWS}>
            {clawd}
            {isInGap && overHead}
          </Box>
          {!isInGap && bubble && (
            <Box position="absolute" anchor="above" right={right} width={width}>
              {bubble}
            </Box>
          )}
        </Box>
      )
    }

    return place.from === 'edge' ? (
      <Box width={0} height={0}>
        <Box position="absolute" anchor="above" right={place.right} bottom={place.up} width={columns} height={ROWS}>
          {clawd}
          {overHead}
        </Box>
      </Box>
    ) : (
      <Box width={0} height={0}>
        <Box position="absolute" right={place.right} bottom={place.up} width={columns} height={ROWS}>
          {clawd}
          {overHead}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const chosen = await read($, settings)
    const isAway = await read($, isHidden)
    const level = LEVELS.find(one => one.energy === chosen.energy)
    const talk = TALK.find(one => one.briefs === chosen.briefs)

    return (
      <Box flexDirection="column" gap="lg">
        <Box flexDirection="column" gap="sm">
          <Text weight="semibold">얼마나 움직일까요?</Text>
          <Box flexWrap="wrap" gap="xs">
            {LEVELS.map(({ energy, label }) => (
              <Button
                key={`energy-${energy}`}
                label={label}
                variant={energy === chosen.energy ? 'primary' : 'secondary'}
                onPress={() => choose($, { energy })}
              />
            ))}
          </Box>
          <Text dimColor>{level?.says ?? ''}</Text>
        </Box>
        <Box flexDirection="column" gap="md">
          <Text weight="semibold">언제 움직일까요?</Text>
          {SWITCHES.map(({ key, label, says }) => (
            <Box justifyContent="space-between" alignItems="center" gap="md">
              <Box flexDirection="column" flexShrink={1}>
                <Text>{label}</Text>
                <Text dimColor size="footnote">
                  {says}
                </Text>
              </Box>
              <Button
                key={key}
                label={chosen[key] ? '켜짐' : '꺼짐'}
                variant={chosen[key] ? 'primary' : 'secondary'}
                onPress={() => choose($, { [key]: !chosen[key] })}
              />
            </Box>
          ))}
        </Box>
        <Box flexDirection="column" gap="sm">
          <Text weight="semibold">얼마나 알려 줄까요?</Text>
          <Box flexWrap="wrap" gap="xs">
            {TALK.map(({ briefs, label }) => (
              <Button
                key={`briefs-${briefs}`}
                label={label}
                variant={briefs === chosen.briefs ? 'primary' : 'secondary'}
                onPress={() => choose($, { briefs })}
              />
            ))}
          </Box>
          <Text dimColor>{talk?.says ?? ''}</Text>
        </Box>
        <Box flexWrap="wrap" gap="xs">
          <Button key="home" label="제자리로" onPress={() => put($, null)} />
          <Button key="hide" label={isAway ? 'Clawd 부르기' : 'Clawd 숨기기'} onPress={() => toggleHidden($)} />
          <Button key="reset" label="처음 설정으로" onPress={() => choose($, DEFAULTS)} />
        </Box>
      </Box>
    )
  })
}
