// Clawd just as Claude Code's own logo has him; what is cute about him is how he moves.
// His body hangs on springs, so a landing squashes and wobbles by itself, and what he
// does is written as little acts that only nudge those springs. Which act comes next, and
// how far, how often and which way it goes, is left to chance. The hooks module says what
// the session is doing (ClawdProps); how he takes it is all here.
import type { ClientModule, ClientPointerEvent, ClientSurface } from 'claude-code'

import type { ClawdProps, Cue, Energy } from '../types'

// A fine grid lets him move smoothly: three of its pixels to one block of the logo.
// A desktop cell is a little over twice as tall as wide, so a pixel comes out square.
const ROWS = 6
const HEIGHT = 70
const ACROSS = 5 // pixels to a column
const DOWN = HEIGHT / ROWS // and to a row

// The logo, block for block:   ▐▛███▜▌
//                             ▝▜█████▛▘
//                               ▘▘ ▝▝
const BLOCK = 3
const BODY = { width: 12 * BLOCK, height: 8 * BLOCK }
const EYES = { at: [2 * BLOCK, 9 * BLOCK], top: 2 * BLOCK, width: BLOCK, height: 2 * BLOCK }
const ARMS = { top: 4 * BLOCK, size: 2 * BLOCK }
const LEGS = { at: [1 * BLOCK, 3 * BLOCK, 8 * BLOCK, 10 * BLOCK], width: BLOCK, height: 2 * BLOCK }
const CLAY = '#D77757'
const INK = '#000000'

const REACH = BODY.width / 2 + ARMS.size // from his middle to the end of an arm
const HOME = 35
const FULL = Math.PI * 2
const EYES_ONLY = 18 // how far to sink for nothing else to show
const ARMS_UP = 12 // level with the top of his head

const TICK_MS = 40
const GRAVITY = 480
const DOZE_AFTER_MS = 90_000
const AWAY_MS = 30_000

const HEART = ['.#.#.', '#####', '#####', '.###.', '..#..']
const ZED = ['####', '..#.', '.#..', '####']

type Pixels = (string | undefined)[][]
type Spring = { at: number; to: number; speed: number; pull: number; drag: number }
type Glide = { at: number; end: number; pace: number } // gets there at an even pace

type Wait = number | (() => boolean) // milliseconds, or until something is so
type Act = Generator<Wait, void, undefined>
type Move = (c: Critter) => Act

type Pair = readonly [number, number] // his left, as we see it, and his right
type Pose = {
  squash?: number // pixels shorter, and wider to match
  lean?: number // how far his top is off his feet
  lids?: number // 1 open, 0 shut
  zoom?: number // how near he has come
  stilts?: number // pixels of extra leg
  girth?: number // and of extra width
  cross?: number // how far his eyes have drifted together
  arms?: number | Pair // pixels raised
  reach?: number | Pair // pixels of extra arm
  look?: Pair // -1 to 1, across and down
  feet?: readonly [number, number, number, number] // pixels lifted
}
type Mode = 'idle' | 'asleep' | ClawdProps['activity']
type Reaction = Cue['kind'] | 'hello' | 'petted' | 'wake' | 'held' | 'dropped' | 'telling'

type Bit = { art: 'heart' | 'zed'; x: number; y: number; at: number; ms: number }

type Critter = {
  props: ClawdProps
  now: number // milliseconds he has lived, by the beat of the screen
  tickedAt: number // when the last beat came, by the computer's clock
  seenCue: number
  wasBusy: boolean
  rules: string // the settings he is going by
  grab?: { across: number; up: number; x: number; y: number; isMoving: boolean } // where on him the pointer took hold
  wasHeld: boolean
  told: number // the last thing he has said
  hasAsked: boolean // to be put where he can be seen
  hasReported: boolean // that he is up and well
  isWatched: boolean
  leftAt?: number // when the window lost the focus
  stirredAt: number // when anything last happened to him; he dozes off some time after
  pointer?: { x: number; y: number }
  isCovering: boolean // a line of the conversation lies where he stands
  clearedAt: number

  doing: Mode | Reaction
  act?: Act
  wait: Wait
  recent: Move[] // what he did last, not to be done again just yet

  x: number
  goal: number
  pace: number // pixels a second
  stride: number // steps taken; his legs go while he moves or trots on the spot
  isTrotting: boolean
  lift: number
  rise: number
  hover: Glide // pixels held above the floor, or below it
  turn: Glide // radians about an upright pole: his back shows halfway
  roll: Glide // radians head over heels
  isHiding: boolean // his face, behind his arms
  isOffstage: boolean // he may leave his patch
  wink?: 0 | 1 // the eye he has shut
  sink: Spring // how far below the floor he is

  // Each of these is a part of a Pose, on its spring.
  squash: Spring
  lean: Spring
  lids: Spring
  zoom: Spring
  stilts: Spring
  girth: Spring
  cross: Spring
  arms: [Spring, Spring]
  reach: [Spring, Spring]
  look: [Spring, Spring]
  feet: [Spring, Spring, Spring, Spring]

  blinkAt: number
  bits: Bit[]
  px: Pixels
  shown: string
  frame: number
}

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!
const between = (low: number, high: number) => low + Math.random() * (high - low)
const chance = (odds: number) => Math.random() < odds
const side = () => (chance(0.5) ? -1 : 1)
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const spring = (pull: number, drag: number, at = 0, to = at): Spring => ({ at, to, speed: 0, pull, drag })

function settle(one: Spring, seconds: number, to = one.to): void {
  one.speed += ((to - one.at) * one.pull - one.speed * one.drag) * seconds
  one.at += one.speed * seconds
}

const isWound = (one: Glide) => one.at === one.end

function wind(one: Glide, end: number, pace: number): void {
  one.end = end
  one.pace = pace
}

/** One step on; true once it is there. */
function glideOn(one: Glide, seconds: number): boolean {
  const left = one.end - one.at
  const step = one.pace * seconds
  const isThere = Math.abs(left) <= step

  one.at = isThere ? one.end : one.at + Math.sign(left) * step

  return isThere
}

/** The same for an angle, where whole turns come to nothing. */
function turnOn(one: Glide, seconds: number): void {
  if (!glideOn(one, seconds)) return

  const turns = one.end / FULL
  if (Math.abs(turns - Math.round(turns)) < 0.001) Object.assign(one, { at: 0, end: 0 })
}

const hatch = (props: ClawdProps): Critter => ({
  props,
  now: 0,
  tickedAt: performance.now(),
  seenCue: props.cue.seq,
  wasBusy: props.isBusy,
  rules: '',
  wasHeld: false,
  told: props.saying,
  hasAsked: false,
  hasReported: false,
  isWatched: true,
  stirredAt: 0,
  isCovering: false,
  clearedAt: 0,
  doing: 'idle',
  wait: 0,
  recent: [],
  x: HOME,
  goal: HOME,
  pace: 0,
  stride: 0,
  isTrotting: false,
  lift: 0,
  rise: 0,
  hover: { at: 0, end: 0, pace: 0 },
  turn: { at: 0, end: 0, pace: 0 },
  roll: { at: 0, end: 0, pace: 0 },
  isHiding: false,
  isOffstage: false,
  zoom: spring(160, 17, 1),
  stilts: spring(190, 16),
  girth: spring(300, 13),
  cross: spring(260, 24),
  reach: [spring(420, 22), spring(420, 22)],
  feet: [spring(1400, 60), spring(1400, 60), spring(1400, 60), spring(1400, 60)],
  sink: spring(260, 16, 34, 0),
  squash: spring(420, 13),
  lean: spring(230, 13),
  arms: [spring(520, 22), spring(520, 22)],
  look: [spring(700, 44), spring(700, 44)],
  lids: spring(900, 52, 1),
  blinkAt: 2600,
  bits: [],
  px: [],
  shown: '',
  frame: 0,
})

// ---- Moves: the words the acts below are made of.

const isGrounded = (c: Critter) => c.lift === 0
const landed = (c: Critter) => () => isGrounded(c)
const wound = (one: Glide) => () => isWound(one)

/** The side with more room on it. */
const roomier = (c: Critter) => (c.x > (c.props.columns * ACROSS) / 2 ? -1 : 1)
const pairOf = (value: number | Pair): Pair => (typeof value === 'number' ? [value, value] : value)

/** Takes up a pose; what it does not name stays as it is. */
function strike(c: Critter, pose: Pose): void {
  for (const part of ['squash', 'lean', 'lids', 'zoom', 'stilts', 'girth', 'cross'] as const) {
    const to = pose[part]
    if (to !== undefined) c[part].to = to
  }
  if (pose.arms !== undefined) pairOf(pose.arms).forEach((to, i) => (c.arms[i]!.to = to))
  if (pose.reach !== undefined) pairOf(pose.reach).forEach((to, i) => (c.reach[i]!.to = to))
  pose.look?.forEach((to, i) => (c.look[i]!.to = to))
  pose.feet?.forEach((to, i) => (c.feet[i]!.to = to))
}

/** A pose written facing right, for either way he may be facing. */
function turned(way: number, pose: Pose): Pose {
  if (way > 0) return pose

  const other: Pose = { ...pose }
  if (pose.lean !== undefined) other.lean = -pose.lean
  if (pose.arms !== undefined) other.arms = [pairOf(pose.arms)[1], pairOf(pose.arms)[0]]
  if (pose.reach !== undefined) other.reach = [pairOf(pose.reach)[1], pairOf(pose.reach)[0]]
  if (pose.look) other.look = [-pose.look[0], pose.look[1]]
  if (pose.feet) other.feet = [pose.feet[3], pose.feet[2], pose.feet[1], pose.feet[0]]

  return other
}

/** One pose after another, so many times over. */
function* beats(c: Critter, times: number, ms: number, ...poses: Pose[]): Act {
  for (let i = Math.round(times); i > 0; i--) {
    for (const pose of poses) {
      strike(c, pose)
      yield ms
    }
  }
}

const springsOf = (c: Critter) => [
  ...[c.squash, c.lean, c.lids, c.zoom, c.stilts, c.girth, c.cross],
  ...[...c.arms, ...c.reach, ...c.look, ...c.feet],
]

/** There at once, with no give in it. */
function snap(c: Critter): void {
  for (const one of springsOf(c)) Object.assign(one, { at: one.to, speed: 0 })
}

/** Lets go of whatever held him up. */
function drop(c: Critter): void {
  if (c.hover.at > 0) {
    c.lift += c.hover.at
    c.hover.at = 0
  }
  wind(c.hover, 0, 90)
}

function tap(c: Critter, foot?: number): void {
  c.feet.forEach((one, i) => (one.to = i === foot ? 3 : 0))
}
const within = (c: Critter, x: number) => clamp(x, REACH + 2, c.props.columns * ACROSS - REACH - 2)

/** Somewhere on his patch that is at least a few steps away. */
function elsewhere(c: Critter): number {
  const least = within(c, 0)
  const most = within(c, Infinity)
  const spot = between(least, most)

  return Math.abs(spot - c.x) > 10 ? spot : c.x - least > most - c.x ? least : most
}

function look(c: Critter, across: number, down = 0): void {
  c.look[0].to = across
  c.look[1].to = down
}

function raise(c: Critter, left: number, right = left): void {
  c.arms[0].to = left
  c.arms[1].to = right
}

function relax(c: Critter): void {
  strike(c, { squash: 0, lean: 0, lids: 1, zoom: 1, stilts: 0, girth: 0, cross: 0, arms: 0, reach: 0, look: [0, 0] })
  tap(c)
  drop(c)
  c.sink.to = 0
  c.isTrotting = false
  c.isHiding = false
  c.isOffstage = false
  c.wink = undefined
  c.goal = c.x
  wind(c.turn, Math.round(c.turn.at / FULL) * FULL, 12)
  wind(c.roll, Math.round(c.roll.at / FULL) * FULL, 12)
}

/** Leaves the ground, and says for how many seconds. */
function leap(c: Critter, height: number): number {
  c.squash.to = 0
  c.squash.speed = -95
  c.rise = Math.sqrt(2 * GRAVITY * height)
  c.lift = 0.01

  return (2 * c.rise) / GRAVITY
}

function toss(c: Critter, art: Bit['art'], x: number, ms: number): void {
  c.bits = [...c.bits.slice(-5), { art, x, y: HEIGHT - 38 + c.sink.at, at: c.now, ms }]
}

/** Crouch, up, and down again; the landing wobbles on its own. */
function* hop(c: Critter, height = between(6, 11)): Act {
  c.squash.to = 5
  yield 110
  leap(c, height)
  yield () => isGrounded(c)
  yield 130
}

function* dash(c: Critter, to: number, pace: number): Act {
  c.goal = within(c, to)
  c.pace = pace
  look(c, Math.sign(c.goal - c.x))
  yield () => c.x === c.goal
  c.squash.speed += 50
}

/** Goes there, taking up one pose after another on the way. */
function* walk(c: Critter, to: number, pace: number, ms: number, ...poses: (Pose | (() => Pose))[]): Act {
  c.goal = within(c, to)
  c.pace = pace
  look(c, Math.sign(c.goal - c.x))
  for (let i = 0; c.x !== c.goal; i++) {
    const pose = poses[i % poses.length]
    if (pose) strike(c, typeof pose === 'function' ? pose() : pose)
    yield ms
  }
}

/** Runs out of speed on his way. */
function* coast(c: Critter, pace: number): Act {
  for (let left = pace; left > 8; left *= 0.8) {
    c.pace = left
    yield 60
  }
  c.goal = c.x
}

/** Off sideways, as crabs go, on very short legs, after a little wind-up the other way. */
function* scuttle(c: Critter, to = elsewhere(c), pace = between(55, 100)): Act {
  const way = Math.sign(within(c, to) - c.x)
  look(c, way)
  c.lean.to = way * -4
  c.squash.to = 2.5
  yield 110
  c.lean.to = 0
  c.squash.to = 0
  yield* dash(c, to, pace)
  yield 170
}

/** Feet still, all the rest from side to side. */
function* wiggle(c: Critter, times: number, size = 4): Act {
  for (let i = 0; i < times; i++) {
    c.lean.to = i % 2 ? -size : size
    yield 95
  }
  c.lean.to = 0
}

// ---- What he may get up to. Each leaves its own numbers to chance, so none runs the same twice.

function* glance(c: Critter): Act {
  for (let looks = between(1, 4); looks > 0; looks--) {
    look(c, pick([-1, -1, 0, 1, 1]), pick([-1, 0, 0, 0, 1]))
    yield between(280, 850)
  }
}

function* tilt(c: Critter): Act {
  const way = side()
  c.lean.to = way * between(4, 8)
  look(c, way, -1)
  yield between(600, 1500)
  if (chance(0.35)) {
    c.lean.to *= -1
    look(c, -way, -1)
    yield between(500, 1000)
  }
}

function* tippyTap(c: Critter): Act {
  c.isTrotting = true
  yield between(350, 900)
  c.isTrotting = false
  if (chance(0.6)) yield* hop(c)
}

/** One foot after the other, like fingers on a table. */
function* drum(c: Critter): Act {
  for (let rounds = between(1, 3); rounds > 0; rounds--) {
    for (const foot of chance(0.5) ? [0, 1, 2, 3] : [3, 2, 1, 0]) {
      tap(c, foot)
      yield 110
    }
  }
  tap(c)
}

function* wander(c: Critter): Act {
  yield* scuttle(c)
  yield* glance(c)
  if (chance(0.4)) yield* scuttle(c)
}

/** All at once, for no reason, as fast as he can. */
function* zoomies(c: Critter): Act {
  for (let runs = between(2, 6); runs > 0; runs--) {
    yield* dash(c, elsewhere(c), between(130, 190))
    yield 60
  }
  // Out of breath.
  for (let i = 0; i < 6; i++) {
    c.squash.to = i % 2 ? 0 : 3
    yield 130
  }
}

/** Looks one way and glides off the other. */
function* moonwalk(c: Critter): Act {
  c.goal = elsewhere(c)
  c.pace = between(22, 34)
  const way = Math.sign(c.goal - c.x)
  look(c, -way)
  c.lean.to = way * -7
  yield () => c.x === c.goal
  c.lean.to = 0
  yield 180
  if (chance(0.5)) yield* twirl(c)
}

function* hopscotch(c: Critter): Act {
  for (let hops = between(2, 5); hops > 0; hops--) {
    c.squash.to = 5
    yield 90
    c.goal = within(c, c.x + side() * between(8, 20))
    c.pace = 55
    look(c, Math.sign(c.goal - c.x))
    leap(c, between(4, 12))
    yield () => isGrounded(c)
    yield between(50, 220)
  }
}

/** Head over heels along the floor. */
function* tumble(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  c.squash.to = 5
  yield 170
  c.squash.to = 0
  c.goal = goal
  c.pace = 75
  wind(c.roll, way * FULL * Math.max(1, Math.round(Math.abs(goal - c.x) / 55)), between(7, 10))
  yield () => isWound(c.roll) && c.x === c.goal
  c.squash.speed = 120
  yield 260
}

function* flip(c: Critter): Act {
  c.squash.to = 7
  yield 190
  raise(c, ARMS_UP)
  wind(c.roll, side() * FULL, FULL / leap(c, between(17, 24)))
  yield () => isGrounded(c) && isWound(c.roll)
  raise(c, 0)
  yield 220
}

/** Up in the air and around, flat as a playing card. */
function* twirl(c: Critter): Act {
  c.squash.to = 6
  yield 150
  wind(c.turn, FULL * pick([1, 1, 2]), 0)
  c.turn.pace = c.turn.end / leap(c, between(14, 20))
  yield () => isGrounded(c) && isWound(c.turn)
  yield 160
}

/** Round and round, and then the room goes on without him. */
function* dizzy(c: Critter): Act {
  wind(c.turn, FULL * Math.round(between(2, 5)), 15)
  yield () => isWound(c.turn)
  for (let size = 7; size > 1; size--) {
    c.lean.to = size % 2 ? size : -size
    look(c, Math.sign(c.lean.to), pick([-1, 0, 1]))
    yield 190
  }
  if (chance(0.4)) yield* flop(c)
}

/** Over on his back, with his legs going. */
function* bellyUp(c: Critter): Act {
  const way = side()
  wind(c.roll, way * Math.PI, 8)
  yield () => isWound(c.roll)
  c.squash.speed = 60
  c.isTrotting = true
  yield between(900, 2200)
  c.isTrotting = false
  yield 200
  wind(c.roll, chance(0.5) ? way * FULL : 0, 9) // on over, or back the way he came
  yield () => isWound(c.roll)
  c.squash.speed = 110
  yield 250
}

/** Flat on the floor; one look; up, and shakes it off. */
function* flop(c: Critter): Act {
  c.squash.to = 14
  c.lids.to = 0
  raise(c, -3)
  yield between(500, 1200)
  c.lids.to = 0.5
  yield between(250, 500)
  relax(c)
  c.squash.speed = -120
  yield 220
  yield* wiggle(c, 6, 5)
}

function* trip(c: Critter): Act {
  c.goal = elsewhere(c)
  c.pace = 95
  const way = Math.sign(c.goal - c.x)
  look(c, way)
  yield between(120, 400)
  c.goal = within(c, c.x + way * 6)
  leap(c, 3)
  yield () => isGrounded(c)
  yield* flop(c)
  // Did anybody see that?
  yield* glance(c)
}

/** Under the floor, and up again somewhere else. */
function* burrow(c: Critter): Act {
  c.squash.to = 6
  yield 160
  c.squash.to = 0
  c.sink.to = 40
  yield () => c.sink.at > 33
  yield between(200, 900)
  c.x = elsewhere(c)
  c.goal = c.x
  if (chance(0.6)) {
    // Only his eyes, to begin with.
    c.sink.to = EYES_ONLY
    yield 380
    yield* glance(c)
  }
  c.sink.to = 0
  raise(c, 7)
  yield 520
}

function* peekaboo(c: Critter): Act {
  for (let times = pick([1, 1, 2]); times > 0; times--) {
    c.isHiding = true
    yield between(500, 1300)
    c.isHiding = false
    raise(c, 9)
    c.lids.at = 1.35
    c.lids.to = 1.35
    c.squash.speed = -130
    yield between(450, 800)
    c.lids.to = 1
    raise(c, 0)
    yield 200
  }
}

function* wave(c: Critter): Act {
  const isLeft = chance(0.4)
  c.lean.to = isLeft ? 3 : -3
  for (let i = 0; i < pick([4, 6, 8]); i++) {
    c.arms[isLeft ? 0 : 1].to = i % 2 ? 4 : ARMS_UP + 2
    yield 140
  }
}

function* bow(c: Critter): Act {
  for (let times = pick([1, 2, 2]); times > 0; times--) {
    c.squash.to = 8
    look(c, 0, 1)
    raise(c, -3)
    yield 380
    c.squash.to = 0
    look(c, 0)
    raise(c, 0)
    yield 280
  }
}

function* stretch(c: Critter): Act {
  c.squash.to = 4
  c.lids.to = 0
  yield 260
  raise(c, ARMS_UP)
  c.squash.to = between(-7, -4)
  yield 320
  // Trembling with how good it feels.
  for (let i = between(6, 14); i > 0; i--) {
    c.lean.to = c.lean.to > 0 ? -1.4 : 1.4
    yield 60
  }
  relax(c)
  c.squash.speed = 130
  yield 500
}

function* yawn(c: Critter): Act {
  c.lids.to = 0.4
  yield 400
  c.lids.to = 0
  c.squash.to = -5
  c.lean.to = side() * 3
  yield between(700, 1200)
  c.squash.to = 4
  c.lean.to = 0
  c.lids.to = 0.5
  yield 600
  yield* shiver(c)
}

function* shiver(c: Critter): Act {
  for (let i = between(8, 14); i > 0; i--) {
    c.lean.to = c.lean.to > 0 ? -1.6 : 1.6
    yield 50
  }
  c.lean.to = 0
  yield 120
}

function* pounce(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  look(c, way, 1)
  c.squash.to = 7
  yield 350
  yield* wiggle(c, pick([6, 8, 12]), 2.4)
  yield between(80, 400)
  c.goal = within(c, c.x + way * between(14, 28))
  c.pace = 65
  leap(c, between(7, 12))
  yield () => isGrounded(c)
  yield 260
}

function* sneeze(c: Critter): Act {
  for (let times = pick([1, 1, 2]); times > 0; times--) {
    c.lids.to = 0.45
    c.squash.to = -3
    yield 380
    c.squash.to = -1
    yield 170
    c.lids.to = 0
    c.squash.to = -6
    c.lean.to = -4
    yield between(250, 600)
    c.squash.to = 0
    c.squash.speed = 250
    c.lean.to = 7
    yield 170
    c.lean.to = 0
    yield 260
  }
  c.lids.to = 1
  yield* glance(c)
}

function* hiccups(c: Critter): Act {
  for (let times = between(2, 5); times > 0; times--) {
    c.lids.to = 1.3
    leap(c, between(2, 5))
    yield () => isGrounded(c)
    c.lids.to = 1
    yield between(350, 1300)
  }
}

function* pushUps(c: Critter): Act {
  const count = Math.round(between(2, 5))
  raise(c, -4)
  look(c, 0, 1)
  for (let i = 1; i <= count; i++) {
    c.squash.to = 12
    yield 330
    c.squash.to = 0
    yield 280 + i * 80 // each one harder than the last
  }
  if (chance(0.5)) return yield* flop(c)
  raise(c, ARMS_UP)
  yield 650
}

function* jacks(c: Critter): Act {
  for (let i = Math.round(between(4, 8)); i > 0; i--) {
    raise(c, i % 2 ? ARMS_UP : -2)
    leap(c, 4)
    yield () => isGrounded(c)
    yield 70
  }
}

function* dance(c: Critter): Act {
  const beat = between(130, 220)
  const step = pick([
    (way: number) => {
      c.lean.to = way * 5
      raise(c, way > 0 ? ARMS_UP : 0, way > 0 ? 0 : ARMS_UP)
    },
    (way: number) => {
      raise(c, way > 0 ? ARMS_UP : 1)
      c.squash.speed += 120
      tap(c, way > 0 ? 0 : 3)
    },
    (way: number) => {
      c.goal = within(c, c.x + way * 6)
      c.pace = 60
      c.lean.to = way * -5
      raise(c, 6 + way * 6, 6 - way * 6)
    },
  ])

  for (let i = 0; i < pick([8, 10, 14]); i++) {
    const way = i % 2 ? 1 : -1
    step(way)
    look(c, way)
    yield beat
  }
  tap(c)
  if (chance(0.4)) yield* twirl(c)
}

/** Comes right up to the glass to see who is there. */
function* stare(c: Critter): Act {
  c.zoom.to = between(1.2, 1.35)
  yield between(500, 900)
  for (let blinks = pick([1, 2, 2]); blinks > 0; blinks--) {
    c.lids.at = 0
    yield between(220, 500)
  }
  if (chance(0.5)) {
    c.lean.to = side() * 5
    yield 700
  }
  c.zoom.to = 1
  yield 500
}

function* sit(c: Critter): Act {
  c.squash.to = 8
  for (let breaths = between(2, 5); breaths > 0; breaths--) {
    c.lean.to = between(-3, 3)
    c.lids.to = pick([0, 0.5, 1])
    yield between(450, 1000)
  }
}

/** The pointer is on his patch: he trots over, looks up at it, and now and then jumps for it. */
function* heel(c: Critter): Act {
  while (c.pointer) {
    const gap = c.pointer.x - c.x
    const isOverhead = c.pointer.y < HEIGHT - 32

    if (c.props.settings.roams && Math.abs(gap) > 22 && Math.abs(within(c, c.pointer.x) - c.x) > 4) {
      yield* scuttle(c, c.pointer.x, between(75, 120))
    } else if (isOverhead && Math.abs(gap) < 16 && chance(0.05)) {
      raise(c, ARMS_UP)
      yield* hop(c, between(8, 15))
      raise(c, 0)
    } else {
      const way = Math.abs(gap) < 5 ? 0 : Math.sign(gap)
      look(c, way, isOverhead ? -1 : 0)
      c.lean.to = way * 4
      yield 120
    }
  }
}

// ---- Thinking.

/** Head on one side, and a foot that will not keep still. */
function* ponder(c: Critter): Act {
  const way = side()
  c.lean.to = way * between(4, 8)
  look(c, way, -1)
  for (let taps = Math.round(between(4, 10)); taps > 0; taps--) {
    tap(c, taps % 2 ? undefined : way > 0 ? 3 : 0)
    yield between(130, 210)
  }
}

/** Up and down, eyes on the ceiling. */
function* pace(c: Critter): Act {
  for (let turns = between(1, 3); turns > 0; turns--) {
    c.goal = elsewhere(c)
    c.pace = between(24, 42)
    look(c, 0, -1)
    yield () => c.x === c.goal
    yield between(100, 500)
  }
}

function* sway(c: Critter): Act {
  const beat = between(320, 520)
  look(c, 0, -1)
  for (let i = between(3, 6); i > 0; i--) {
    c.lean.to = c.lean.to > 0 ? -5 : 5
    yield beat
  }
}

function* aha(c: Critter): Act {
  look(c, 0, -1)
  c.lids.to = 1.3
  yield 250
  raise(c, 0, ARMS_UP)
  yield* hop(c, 8)
  yield 450
}

/** A claw up to his head, for a good scratch. */
function* scratch(c: Critter): Act {
  const arm = c.arms[pick([0, 1] as const)]
  c.lean.to = arm === c.arms[1] ? -3 : 3
  look(c, 0, -1)
  for (let i = between(6, 14); i > 0; i--) {
    arm.to = arm.to > 10 ? 6 : 13
    yield 80
  }
}

// ---- Working.

function* hammer(c: Critter): Act {
  const beat = between(85, 135)
  const force = between(35, 85)
  look(c, 0, 1)
  for (let i = Math.round(between(8, 24)); i > 0; i--) {
    raise(c, i % 2 ? 10 : -3, i % 2 ? -3 : 10)
    c.lean.to = i % 2 ? 2 : -2
    tap(c, i % 2 ? 0 : 3)
    c.squash.speed += force
    yield beat
  }
}

/** Both arms at once, with all his weight behind them. */
function* pound(c: Critter): Act {
  look(c, 0, 1)
  for (let blows = between(2, 6); blows > 0; blows--) {
    raise(c, ARMS_UP)
    c.squash.to = -4
    yield 180
    raise(c, -4)
    c.squash.to = 4
    c.squash.speed = 170
    yield 150
  }
}

function* jog(c: Critter): Act {
  c.isTrotting = true
  for (let i = Math.round(between(8, 18)); i > 0; i--) {
    raise(c, i % 2 ? 7 : -2, i % 2 ? -2 : 7)
    yield 115
  }
}

/** A step back to look it over; a nod, or another go at it from the other side. */
function* inspect(c: Critter): Act {
  const way = side()
  c.lean.to = way * 6
  look(c, way)
  yield between(300, 650)
  if (chance(0.4)) return yield* scuttle(c)
  c.lean.to = 0
  look(c, 0, 1)
  c.squash.speed += 80
  yield 280
}

/** Somewhere else, quick, and on with it there. */
function* hurry(c: Critter): Act {
  yield* dash(c, elsewhere(c), between(110, 160))
  yield* hammer(c)
}

function* stamp(c: Critter): Act {
  for (let i = Math.round(between(6, 12)); i > 0; i--) {
    tap(c, i % 2 ? 0 : 3)
    c.lean.to = i % 2 ? -5 : 5
    c.squash.speed += 90
    yield 150
  }
}

/** Arms going round like the sails of a mill. */
function* windmill(c: Critter): Act {
  for (let i = between(14, 28); i > 0; i--) {
    raise(c, 5 + 8 * Math.sin(i * 0.9), 5 + 8 * Math.sin(i * 0.9 + 1.6))
    c.squash.speed += 20
    yield 60
  }
}

// ---- Looking for something.

function* peer(c: Critter): Act {
  yield* scuttle(c, elsewhere(c), between(75, 125))
  const way = side()
  c.lean.to = way * 7
  look(c, way, pick([-1, 0, 1]))
  yield between(250, 600)
}

function* tiptoe(c: Critter): Act {
  c.squash.to = -7
  raise(c, 3)
  for (let looks = between(2, 4); looks > 0; looks--) {
    look(c, side(), -1)
    yield between(220, 480)
  }
}

/** Flat on his belly, to see underneath. */
function* underneath(c: Critter): Act {
  c.squash.to = 11
  yield 250
  c.goal = elsewhere(c)
  c.pace = 34
  look(c, Math.sign(c.goal - c.x), 1)
  yield () => c.x === c.goal
  yield 200
}

function* turnAbout(c: Critter): Act {
  wind(c.turn, FULL, between(6, 10))
  yield () => isWound(c.turn)
  yield* glance(c)
}

/** Jumps to see over whatever is in the way. */
function* lookOver(c: Critter): Act {
  c.lids.to = 1.25
  for (let jumps = between(1, 3); jumps > 0; jumps--) {
    look(c, side(), -1)
    yield* hop(c, between(9, 16))
  }
}

// ---- When something has happened to him.

function* snuggle(c: Critter): Act {
  c.isTrotting = true
  yield* wiggle(c, pick([5, 7, 9]), 3)
}

function* melt(c: Critter): Act {
  c.squash.to = 13
  yield between(600, 1100)
  toss(c, 'heart', c.x + between(-9, 9), 1300)
  c.squash.to = 0
  c.squash.speed = -150
  yield 350
}

/** Two long sighs. */
function* sigh(c: Critter): Act {
  raise(c, -4)
  look(c, 0, 1)
  for (let i = 0; i < 2; i++) {
    c.squash.to = 2
    yield 700
    c.squash.to = 8
    c.lids.to = 0.5
    yield 1300
  }
}

/** Turns his back on everybody. */
function* sulk(c: Critter): Act {
  wind(c.turn, Math.PI, 8)
  yield () => isWound(c.turn)
  c.squash.to = 6
  raise(c, -4)
  yield between(1800, 3000)
  wind(c.turn, FULL, 8)
  yield () => isWound(c.turn)
}

// ---- Faces.

function* wink(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { lean: 4, look: [0.4, 0] }))
  yield 240
  c.wink = way > 0 ? 1 : 0
  yield between(350, 750)
  c.wink = undefined
  yield 350
}

function* crossEyed(c: Critter): Act {
  strike(c, { cross: 5, look: [0, 0.6] })
  yield between(800, 1600)
  strike(c, { cross: 0, look: [0, 0] })
  yield* beats(c, 2, 120, { lean: 3 }, { lean: -3 })
}

function* eyeRoll(c: Critter): Act {
  const way = side()
  const end = 12 * pick([1, 1, 2])
  for (let i = 0; i <= end; i++) {
    look(c, way * 1.4 * Math.sin((i * FULL) / 12), -1.4 * Math.cos((i * FULL) / 12))
    yield 65
  }
}

/** The way a cat says it likes you. */
const slowBlink: Move = c =>
  beats(c, pick([1, 2, 2, 3]), 330, { lids: 0.5 }, { lids: 0 }, { lids: 0 }, { lids: 0.5 }, { lids: 1 }, {})

function* squint(c: Critter): Act {
  strike(c, turned(side(), { lids: 0.35, lean: 8, zoom: 1.12, look: [1, 0] }))
  yield between(900, 1800)
  strike(c, { lids: 1.3, lean: 0 })
  yield 450
}

function* bugEyed(c: Critter): Act {
  strike(c, { lids: 1.4, squash: -3 })
  yield between(700, 1500)
  for (let i = 0; i < 3; i++) {
    c.lids.at = 0
    yield 190
  }
}

function* sideEye(c: Critter): Act {
  strike(c, turned(side(), { look: [1.3, 0], lids: 0.6 }))
  yield between(1200, 2600)
}

function* nodOff(c: Critter): Act {
  for (let nods = pick([1, 2, 3]); nods > 0; nods--) {
    strike(c, { lids: 0.3, squash: 6, lean: between(-5, 5) })
    yield between(700, 1300)
    strike(c, { lids: 1.2, squash: 0, lean: 0 })
    c.squash.speed = -120
    yield 450
  }
}

function* rubEyes(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { lids: 0, lean: -4, squash: 2 }))
  yield* beats(c, between(4, 7), 90, turned(way, { arms: [0, 10], reach: [0, -3] }), turned(way, { arms: [0, 6], reach: [0, -1] }))
  strike(c, { lids: 1, arms: 0, reach: 0, lean: 0 })
  yield 250
  c.lids.at = 0
  yield 350
}

/** Something small is buzzing about; a snatch at it, and it is gone. */
function* fly(c: Critter): Act {
  for (let i = between(6, 12); i > 0; i--) {
    look(c, between(-1.4, 1.4), between(-1.4, 0.8))
    yield between(90, 320)
  }
  strike(c, { arms: 14, reach: -4, squash: -5, look: [0, -1] })
  yield 420
  strike(c, { arms: 0, reach: 0, squash: 2, look: [0, 1] })
  yield 400
  yield* glance(c)
}

function* birdwatch(c: Critter): Act {
  const way = side()
  for (let i = -5; i <= 5; i++) {
    strike(c, { look: [way * i * 0.27, -1.2], lean: way * i * 1.3 })
    yield 190
  }
}

// ---- Gestures.

const nod: Move = c => beats(c, between(2, 4), 170, { squash: 5, look: [0, 1] }, { squash: -1, look: [0, 0] })
const shakeHead: Move = c => beats(c, between(2, 4), 160, { lean: -5, look: [-1, 0] }, { lean: 5, look: [1, 0] })
const headbang: Move = c =>
  beats(c, between(5, 10), 130, { squash: 9, look: [0, 1], lids: 0, arms: 8 }, { squash: -4, look: [0, -1], arms: 12 })
const giggle: Move = c => beats(c, between(7, 13), 80, { lids: 0, squash: 3 }, { squash: -0.5 })

function* shrug(c: Critter): Act {
  strike(c, turned(side(), { arms: 9, reach: 4, squash: 3, lean: 4, look: [0, -1] }))
  yield between(600, 1000)
  strike(c, { arms: 0, reach: 0, squash: 0, lean: 0 })
  c.squash.speed = 60
  yield 250
}

function* laugh(c: Critter): Act {
  yield* beats(c, between(6, 12), 95, { lids: 0, squash: 6, arms: 2 }, { squash: -4, arms: 7 })
  if (chance(0.6)) yield* bellyUp(c)
}

/** Hides his face, peeps out with one eye, and hides it again. */
function* shy(c: Critter): Act {
  c.isHiding = true
  yield* beats(c, 3, 220, { lean: 4 }, { lean: -4 })
  c.isHiding = false
  c.wink = pick([0, 1] as const)
  strike(c, { arms: 8, reach: -3, lean: 0 })
  yield between(500, 1000)
  c.isHiding = true
  c.wink = undefined
  yield* beats(c, 2, 200, { lean: 4 }, { lean: -4 })
}

function* salute(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { squash: -4, arms: [-2, 14], reach: [-3, -2] }))
  yield between(800, 1300)
  strike(c, { arms: -2, reach: 0, squash: 0 })
  c.squash.speed = 70
  yield 300
}

function* point(c: Critter): Act {
  const way = side()
  for (let times = pick([1, 2, 3]); times > 0; times--) {
    strike(c, turned(way, { arms: [0, 4], reach: [0, 13], lean: 5, look: [1, 0] }))
    yield between(350, 700)
    strike(c, turned(way, { reach: [0, 2], look: [0, 0], lean: 0 }))
    yield 200
  }
}

function* beckon(c: Critter): Act {
  const way = side()
  const pose = (arm: number, reach: number) => turned(way, { arms: [0, arm], reach: [0, reach], lean: -4, look: [-0.5, 0] })
  yield* beats(c, between(3, 6), 170, pose(11, 7), pose(3, 3))
}

const clap: Move = c => beats(c, between(5, 10), 110, { arms: 10, reach: 6, squash: -1 }, { arms: 10, reach: -4, squash: 2 })

function* flex(c: Critter): Act {
  const first = side()
  for (const way of [first, -first]) {
    strike(c, turned(way, { arms: [1, 13], reach: [-3, 0], lean: 5, look: [1, -1], squash: -2 }))
    yield 260
    yield* beats(c, 4, 80, { girth: 6 }, { girth: 0 })
  }
}

/** One arm to the sky, chest out, and hold it. */
function* hero(c: Critter): Act {
  c.squash.to = 6
  yield 220
  strike(c, turned(side(), { squash: -6, arms: [2, 15], reach: [-3, 4], lean: 6, look: [1, -1], zoom: 1.15 }))
  yield between(1100, 2000)
}

function* proud(c: Critter): Act {
  strike(c, { arms: 2, reach: -3, squash: -5, girth: 7, lids: 0 })
  yield 500
  yield* beats(c, pick([2, 3]), 300, { squash: 0 }, { squash: -6 })
}

/** Great sweeping bars, a finish, and a bow. */
function* conduct(c: Critter): Act {
  const beat = between(240, 360)
  for (let i = Math.round(between(4, 8)); i > 0; i--) {
    strike(c, turned(i % 2 ? 1 : -1, { arms: [1, 14], reach: [7, 2], lean: 6, look: [1, -1] }))
    yield beat
  }
  strike(c, { arms: 15, reach: 3, squash: -6, lean: 0, look: [0, -1] })
  yield 650
  yield* bow(c)
}

function* guitar(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { reach: [9, -2], lean: -6, lids: 0 }))
  yield* beats(c, between(6, 12), 100, turned(way, { arms: [10, 6], squash: 4 }), turned(way, { arms: [10, -2], squash: 0 }))
  strike(c, turned(way, { lean: -11, arms: [10, 14], feet: [0, 0, 5, 5] }))
  yield 550
}

function* juggle(c: Critter): Act {
  let way = side()
  for (let i = between(10, 20); i > 0; i--) {
    way = -way
    strike(c, turned(way, { arms: [1, 11], look: [1, -1.3], lean: 1.5 }))
    yield 150
  }
  // Dropped it.
  strike(c, turned(way, { arms: 0, look: [1, 1.2], lean: 5, squash: 5 }))
  yield 700
}

/** Slow, and quicker, and quicker, and a crash at the end. */
function* drumSolo(c: Critter): Act {
  let way = side()
  for (let ms = 240; ms > 50; ms *= 0.9) {
    way = -way
    strike(c, turned(way, { arms: [-3, 7], lean: 2, look: [0, 1] }))
    c.squash.speed += 35
    yield ms
  }
  strike(c, { arms: 14, reach: 6, squash: -5, lean: 0, look: [0, 0] })
  yield 650
}

function* blowKiss(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { arms: [0, 9], reach: [0, -4], lids: 0, lean: -3 }))
  yield 380
  toss(c, 'heart', c.x + way * 12, 1500)
  strike(c, turned(way, { arms: [0, 7], reach: [0, 11], lids: 1, lean: 6 }))
  yield 750
}

// ---- Exercise.

const squats: Move = c => beats(c, between(3, 5), 330, { squash: 10, arms: 6, reach: 6 }, { squash: -2, arms: 0, reach: 0 })
const sideBends: Move = c => beats(c, between(2, 4), 380, { lean: 10, arms: [14, -3] }, { lean: -10, arms: [-3, 14] })
const march: Move = c =>
  beats(c, between(4, 8), 230, { feet: [5, 5, 0, 0], arms: [-2, 9], lean: 3 }, { feet: [0, 0, 5, 5], arms: [9, -2], lean: -3 })

function* waistTwists(c: Critter): Act {
  let way = side()
  for (let i = between(4, 8); i > 0; i--) {
    way = -way
    wind(c.turn, way * 0.95, 10)
    strike(c, turned(way, { look: [1.2, 0], arms: 4, reach: [-4, 7] }))
    yield 270
  }
}

/** On two legs out of the four, for as long as it lasts. */
function* balance(c: Critter): Act {
  const way = side()
  wind(c.roll, way * 0.42, 3)
  c.lids.to = 1.2
  for (let i = between(6, 11); i > 0; i--) {
    strike(c, { arms: [between(-2, 11), between(-2, 11)], reach: 5 })
    yield between(130, 260)
    wind(c.roll, way * between(0.22, 0.58), 1.8)
  }
  wind(c.roll, 0, 7)
  yield wound(c.roll)
  c.squash.speed = 120
  yield 300
}

function* kicks(c: Critter): Act {
  let way = side()
  for (let i = between(2, 4); i > 0; i--) {
    way = -way
    strike(c, { squash: 5, arms: 5 })
    yield 170
    strike(c, turned(way, { squash: -2, arms: [12, 3], reach: 4 }))
    wind(c.roll, way * -0.75, 13)
    yield 280
    wind(c.roll, 0, 9)
    yield 230
  }
}

function* box(c: Critter): Act {
  c.isTrotting = true
  for (let i = between(6, 13); i > 0; i--) {
    const way = side()
    strike(c, turned(way, { arms: [6, 6], reach: [-2, 14], lean: 5, look: [1, 0] }))
    yield 100
    strike(c, { reach: -2, lean: 0 })
    yield between(60, 260)
  }
  c.isTrotting = false
  if (chance(0.5)) {
    strike(c, { arms: 14, reach: 0 })
    yield 600
  }
}

/** Something very heavy, all the way up. */
function* barbell(c: Critter): Act {
  strike(c, { squash: 11, arms: -4, reach: 6, look: [0, 1] })
  yield 450
  for (let arm = -4; arm <= 12; arm += 2) {
    strike(c, { arms: arm, squash: 11 - (arm + 4) * 0.8, lean: arm % 4 ? 1.4 : -1.4 })
    yield between(90, 190)
  }
  strike(c, { arms: 14, lids: 0 })
  yield* beats(c, 4, 70, { lean: 1.4 }, { lean: -1.4 })
  strike(c, { arms: -4, lids: 1, lean: 0 })
  c.squash.speed = 220
  yield 450
}

function* jumpRope(c: Critter): Act {
  for (let jumps = between(4, 10); jumps > 0; jumps--) {
    strike(c, { arms: -3, reach: 6 })
    leap(c, 4.5)
    yield 110
    c.arms[0].to = 5
    c.arms[1].to = 5
    yield landed(c)
    yield 50
  }
  if (chance(0.4)) yield* flop(c)
}

function* trampoline(c: Critter): Act {
  for (const height of [4, 8, 13, 19, 26].slice(0, pick([3, 4, 5]))) {
    strike(c, { arms: height > 10 ? 13 : 3, reach: height > 10 ? 4 : 0 })
    leap(c, height)
    yield landed(c)
  }
  yield 350
}

/** Down, and down, like a spring, until it lets go. */
function* coil(c: Critter): Act {
  for (let squash = 2; squash <= 14; squash += 2) {
    strike(c, { squash, lean: squash % 4 ? 1 : -1 })
    yield 110
  }
  yield between(150, 600)
  strike(c, { arms: 13, lean: 0 })
  leap(c, 32)
  yield landed(c)
  yield 450
}

function* lunges(c: Critter): Act {
  let way = side()
  for (let i = between(2, 4); i > 0; i--) {
    way = -way
    const from = c.x
    c.goal = within(c, c.x + way * 10)
    c.pace = 60
    strike(c, turned(way, { squash: 9, lean: 7, arms: [9, 0], reach: [0, 6], look: [1, 0] }))
    yield 430
    c.goal = from
    strike(c, { squash: 0, lean: 0, arms: 0, reach: 0 })
    yield 280
  }
}

function* hula(c: Critter): Act {
  const way = side()
  for (let i = between(28, 60); i > 0; i--) {
    strike(c, { lean: way * 7 * Math.sin(i * 0.7), squash: 2.5 + 2.5 * Math.cos(i * 0.7), arms: 9, reach: 2 })
    yield 55
  }
}

// ---- Ways of getting about.

/** Nobody is to hear him. */
function* sneak(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  c.pace = 45
  strike(c, { squash: 7, reach: -3 })
  for (let steps = 12; steps > 0 && Math.abs(goal - c.x) > 1; steps--) {
    c.goal = within(c, c.x + way * Math.min(9, Math.abs(goal - c.x)))
    look(c, way)
    yield () => c.x === c.goal
    look(c, pick([way, -way]))
    yield between(160, 460)
  }
}

/** The way his kind walk: sideways, claws up and snapping. */
const crab: Move = c => walk(c, elsewhere(c), 40, 110, { arms: 11, reach: 5, look: [0, 0] }, { arms: 11, reach: 0 })
const penguin: Move = c =>
  walk(c, elsewhere(c), 20, 210, { lean: 7, arms: -3, reach: 2, feet: [4, 4, 0, 0] }, { lean: -7, feet: [0, 0, 4, 4] })
const zombie: Move = c => walk(c, elsewhere(c), 15, 430, { arms: 8, reach: 9, lids: 0.5, lean: 5, squash: 2 }, { lean: -5, squash: 0 })
const tightrope: Move = c =>
  walk(c, elsewhere(c), 15, 240, () => ({ arms: [between(-2, 11), between(-2, 11)], reach: 8, lean: between(-6, 6), look: [0, 1] }))

function* limbo(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  yield* walk(c, goal, 20, 170, turned(way, { lean: -13, squash: 8, arms: 3, reach: 5 }), turned(way, { lean: -11, squash: 10 }))
  strike(c, { lean: 0, squash: -5, arms: 13, reach: 0 })
  yield 550
}

/** Nose down, on the trail of something. */
function* sniff(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  yield* walk(c, goal, 24, 110, { squash: 10, lean: way * 6, look: [way, 1.2] }, { squash: 7, lean: way * 8 })
  strike(c, { squash: -3, lean: 0, lids: 1.3, look: [0, 0] })
  yield 600
}

function* inchworm(c: Critter): Act {
  const way = roomier(c)
  c.pace = 26
  for (let pulls = between(3, 6); pulls > 0; pulls--) {
    strike(c, { girth: 14, squash: 6 })
    c.goal = within(c, c.x + way * 5)
    yield 320
    strike(c, { girth: -10, squash: -6 })
    c.goal = within(c, c.x + way * 5)
    yield 320
  }
}

/** Arms for ears. */
function* bunny(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  strike(c, { arms: 16, reach: -2 })
  yield 250
  for (let hops = 9; hops > 0 && Math.abs(goal - c.x) > 1; hops--) {
    c.goal = within(c, c.x + way * Math.min(11, Math.abs(goal - c.x)))
    c.pace = 55
    leap(c, 6)
    yield landed(c)
    yield 80
  }
  yield 250
}

function* frog(c: Critter): Act {
  for (let leaps = pick([1, 2, 3]); leaps > 0; leaps--) {
    strike(c, { squash: 11, girth: 4, arms: -4 })
    yield 300
    yield* beats(c, 2, 130, { girth: 12 }, { girth: 3 })
    c.goal = elsewhere(c)
    c.pace = 90
    leap(c, 15)
    yield landed(c)
    c.goal = c.x
  }
  c.squash.to = 11
  yield 400
}

/** A run, and the rest of the way on his belly. */
function* slide(c: Critter): Act {
  const way = roomier(c)
  c.goal = within(c, way * Infinity)
  c.pace = 150
  look(c, way)
  yield 200
  strike(c, turned(way, { squash: 13, lean: -5, arms: [4, 8], reach: [0, 6] }))
  yield* coast(c, 130)
  yield 350
}

/** Full tilt one way, heels in, and full tilt back. */
function* brake(c: Critter): Act {
  for (let runs = between(2, 4); runs > 0; runs--) {
    const way = roomier(c)
    c.goal = within(c, way * Infinity)
    c.pace = 140
    look(c, way)
    yield between(140, 320)
    strike(c, turned(way, { lean: -11, squash: 5, arms: 6, reach: 3 }))
    yield* coast(c, 100)
    strike(c, { lean: 0, squash: 0, arms: 0, reach: 0 })
    yield 100
  }
}

function* ice(c: Critter): Act {
  c.isTrotting = true
  c.lids.to = 1.3
  for (let i = Math.round(between(6, 13)); i > 0; i--) {
    strike(c, { lean: between(5, 12) * (i % 2 ? 1 : -1), arms: [between(-3, 14), between(-3, 14)], reach: 5 })
    yield 125
  }
  c.isTrotting = false
  wind(c.roll, (side() * FULL) / 4, 11)
  leap(c, 5)
  yield landed(c)
  yield 700
  wind(c.roll, 0, 8)
  yield wound(c.roll)
  yield 200
}

/** Faster and faster on the spot, until the spot gets away from him. */
function* treadmill(c: Critter): Act {
  const way = -roomier(c)
  c.isTrotting = true
  for (let i = 0; i < 16; i++) {
    strike(c, turned(way, { lean: 5, look: [1, 0], arms: i % 2 ? [9, -2] : [-2, 9] }))
    yield 170 - i * 8
  }
  c.isTrotting = false
  c.goal = within(c, c.x - way * 45)
  c.pace = 170
  strike(c, turned(way, { lean: 12, arms: 13, lids: 1.4 }))
  yield () => c.x === c.goal
  yield* flop(c)
}

/** Into the wind: all that running, and he still goes backwards. */
function* headwind(c: Critter): Act {
  const way = -roomier(c)
  c.goal = within(c, c.x - way * 20)
  c.pace = 9
  strike(c, { lids: 0.5, look: [way, 0], arms: 3 })
  c.isTrotting = true
  yield* beats(c, between(6, 10), 130, turned(way, { lean: 13, squash: 4, reach: [7, -3] }), turned(way, { lean: 11, squash: 3, reach: [5, -3] }))
  c.isTrotting = false
  // It drops, and he does not.
  strike(c, { lids: 1.4 })
  yield* dash(c, c.x + way * 24, 130)
  yield* flop(c)
}

/** Out at one side, and in again at the other. */
function* offstage(c: Critter): Act {
  const way = side()
  const width = c.props.columns * ACROSS
  const out = REACH + 5
  c.isOffstage = true
  c.pace = between(60, 100)
  c.goal = way > 0 ? width + out : -out
  look(c, way)
  yield () => c.x === c.goal
  yield between(300, 1300)
  c.x = way > 0 ? -out : width + out
  c.goal = within(c, between(0, width))
  yield () => c.x === c.goal
  c.isOffstage = false
  yield 200
}

/** Out of sight, and then half of him, looking back round the corner. */
function* corner(c: Critter): Act {
  const way = side()
  const edge = way > 0 ? c.props.columns * ACROSS : 0
  c.isOffstage = true
  c.pace = 80
  c.goal = edge + way * (REACH + 5)
  look(c, way)
  yield () => c.x === c.goal
  yield between(400, 1100)
  c.pace = 30
  c.goal = edge + way * 4
  strike(c, { look: [-way, 0], lean: way * -5 })
  yield () => c.x === c.goal
  yield between(600, 1500)
  c.goal = within(c, edge)
  c.pace = 70
  yield () => c.x === c.goal
  c.isOffstage = false
}

function* tornado(c: Critter): Act {
  wind(c.turn, FULL * Math.round(between(4, 7)), 17)
  strike(c, { arms: 6, reach: 5 })
  while (!isWound(c.turn)) {
    c.goal = elsewhere(c)
    c.pace = 60
    yield () => c.x === c.goal || isWound(c.turn)
  }
  c.goal = c.x
  yield* beats(c, 3, 190, { lean: 6, arms: 0, reach: 0 }, { lean: -6 })
}

/** Over on his side, on his head, on his other side, one thud at a time. */
function* crate(c: Critter): Act {
  const way = roomier(c)
  strike(c, { reach: -6, stilts: -5 })
  yield 260
  for (let quarter = 1; quarter <= 4; quarter++) {
    c.goal = within(c, c.x + way * 9)
    c.pace = 50
    wind(c.roll, (way * FULL * quarter) / 4, 8)
    yield wound(c.roll)
    c.squash.speed = 90
    yield between(180, 450)
  }
}

// ---- Up, and down.

function* float(c: Critter): Act {
  strike(c, { arms: 5, reach: 4, lids: 1.2, look: [0, 1] })
  c.pace = 10
  for (let i = between(4, 7); i > 0; i--) {
    wind(c.hover, between(11, 22), 17)
    c.goal = within(c, c.x + between(-9, 9))
    c.lean.to = between(-6, 6)
    yield 520
  }
  drop(c)
  yield landed(c)
  yield 300
}

/** So calm that he leaves the ground; and then he notices. */
function* meditate(c: Critter): Act {
  strike(c, { squash: 4, stilts: -6, lids: 0, arms: 1, reach: -2 })
  yield 900
  for (const height of [8, 12, 9, 13]) {
    wind(c.hover, height, 8)
    yield 850
  }
  strike(c, { lids: 1.4, stilts: 0 })
  yield 350
  drop(c)
  yield landed(c)
  yield 350
}

function* moonJump(c: Critter): Act {
  for (let jumps = pick([1, 2, 3]); jumps > 0; jumps--) {
    strike(c, { squash: 7, arms: 0 })
    yield 260
    strike(c, { squash: -3, arms: 7, reach: 3 })
    c.goal = elsewhere(c)
    c.pace = 16
    wind(c.hover, 22, 26)
    yield wound(c.hover)
    raise(c, 11)
    wind(c.hover, 0, 20)
    yield wound(c.hover)
    c.goal = c.x
    c.squash.speed = 80
    yield 200
  }
}

/** Three, two, one; and down again under a parachute. */
function* rocket(c: Critter): Act {
  for (let i = 0; i < 14; i++) {
    strike(c, { squash: 3 + i * 0.7, lean: i % 2 ? 1.2 : -1.2, arms: -4, reach: -3 })
    yield 60
  }
  strike(c, { squash: -8, girth: -8, lean: 0, look: [0, -1] })
  wind(c.hover, 76, 170)
  yield wound(c.hover)
  yield between(300, 900)
  strike(c, { squash: 0, girth: 0, arms: 15, reach: 1, look: [0, 1] })
  wind(c.hover, 0, 24)
  for (let way = side(); !isWound(c.hover); way = -way) {
    c.lean.to = way * 7
    yield 380
  }
  c.squash.speed = 90
  yield 250
}

/** Gone at one jump; and a while later down he comes, somewhere else. */
function* skyfall(c: Critter): Act {
  c.squash.to = 9
  yield 260
  strike(c, { squash: -7, arms: 13 })
  wind(c.hover, 78, 240)
  yield wound(c.hover)
  yield between(400, 1400)
  c.x = elsewhere(c)
  c.goal = c.x
  strike(c, { arms: 13, reach: 4, lids: 1.4, squash: 0 })
  drop(c)
  yield landed(c)
  yield* flop(c)
}

/** Down, and up again, without a muscle moved. */
function* elevator(c: Critter): Act {
  wind(c.hover, -34, 26)
  yield wound(c.hover)
  yield between(300, 1000)
  wind(c.hover, 0, 26)
  yield wound(c.hover)
  yield 250
}

/** A flight of stairs that is not there. */
function* stairs(c: Critter): Act {
  const way = roomier(c)
  c.pace = 40
  for (const step of [1, 2, 3, 4, 3, 2, 1, 0]) {
    const isDown = c.hover.end > step * -8
    c.goal = within(c, c.x + (isDown ? way : -way) * 7)
    look(c, isDown ? way : -way)
    wind(c.hover, step * -8, 70)
    yield step === 4 ? between(500, 900) : 300
  }
}

/** Up to his middle in it. */
function* swim(c: Critter): Act {
  wind(c.hover, -13, 45)
  yield 380
  for (let lengths = pick([1, 2]); lengths > 0; lengths--) {
    yield* walk(c, elsewhere(c), 24, 140, { arms: [13, 1], reach: [2, 6], lean: 4 }, { arms: [6, 7], lean: 0 }, { arms: [1, 13], reach: [6, 2], lean: -4 }, { arms: [7, 6], lean: 0 })
  }
  wind(c.hover, 0, 60)
  strike(c, { arms: 0, reach: 0, lean: 0 })
  yield wound(c.hover)
  yield* shiver(c)
}

/** Head first into the floor, feet last. */
function* dive(c: Critter): Act {
  c.squash.to = 7
  yield 230
  raise(c, 14)
  leap(c, 20)
  wind(c.roll, side() * Math.PI, 9)
  yield landed(c)
  c.sink.to = 46
  c.sink.speed = 130
  c.isTrotting = true
  yield () => c.sink.at > 38
  yield between(300, 900)
  Object.assign(c.roll, { at: 0, end: 0 })
  c.x = elsewhere(c)
  c.goal = c.x
  c.isTrotting = false
  c.sink.to = 0
  yield 650
}

/** Here; no, here; no, over here. */
function* moles(c: Critter): Act {
  for (let holes = between(3, 5); holes > 0; holes--) {
    c.sink.to = 42
    yield () => c.sink.at > 33
    c.x = elsewhere(c)
    c.goal = c.x
    c.sink.to = EYES_ONLY
    look(c, side())
    yield between(280, 620)
  }
  c.sink.to = 0
  yield 400
}

/** Nothing of him but his eyes, on patrol. */
function* submarine(c: Critter): Act {
  c.sink.to = EYES_ONLY
  yield 420
  for (let legs = pick([1, 2]); legs > 0; legs--) {
    yield* walk(c, elsewhere(c), 28, 300)
    yield* glance(c)
  }
  c.sink.to = 0
  yield 380
}

function* dig(c: Critter): Act {
  for (let depth = 2; depth <= 20; depth += 2) {
    c.sink.to = depth
    strike(c, turned(depth % 4 ? 1 : -1, { arms: [-3, 9], lean: 3, look: [0, 1] }))
    yield 135
  }
  strike(c, { arms: 4, lean: 0 })
  yield* glance(c)
  c.sink.to = 0
  leap(c, 8)
  yield landed(c)
  yield 200
}

/** Flaps for all he is worth, gets a little way up, and that is that. */
function* flutter(c: Critter): Act {
  for (let i = 0; i < 24; i++) {
    strike(c, { arms: i % 2 ? 13 : -4, reach: 5, lids: 1.2 })
    wind(c.hover, Math.max(0, i - 5) * 0.9, 20)
    yield 80
  }
  drop(c)
  yield landed(c)
  if (chance(0.5)) yield* flop(c)
  else yield 300
}

function* superman(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  c.squash.to = 6
  yield 220
  strike(c, { squash: -3, arms: 14, reach: -1 })
  wind(c.hover, 14, 60)
  wind(c.roll, way * 1.3, 5)
  yield 340
  c.goal = goal
  c.pace = 55
  yield () => c.x === c.goal
  wind(c.roll, 0, 6)
  yield wound(c.roll)
  drop(c)
  yield landed(c)
  yield 250
}

// ---- On the floor.

/** Arms and legs tucked in, like a cat on a cushion. */
function* loaf(c: Critter): Act {
  strike(c, { stilts: -6, reach: -6, squash: 1 })
  yield 600
  for (let breaths = between(2, 4); breaths > 0; breaths--) {
    c.lids.to = pick([0, 0, 0.4, 1])
    yield between(700, 1400)
  }
}

/** Everything in; and out again, one thing at a time. */
function* turtle(c: Critter): Act {
  strike(c, { stilts: -6, squash: 2, lids: 0 })
  c.isHiding = true
  yield between(700, 1700)
  c.isHiding = false
  Object.assign(c.reach[0], { at: -6, to: -6 })
  Object.assign(c.reach[1], { at: -6, to: -6 })
  c.lids.to = 1
  yield 450
  c.reach[0].to = 0
  yield 280
  c.reach[1].to = 0
  yield 280
  strike(c, { stilts: 0, squash: 0 })
  yield 350
}

/** Over he goes, and back up, and over, and less, and less. */
function* roly(c: Critter): Act {
  let way = side()
  strike(c, { stilts: -5, reach: -6 })
  yield 260
  for (let swing = 1.15; swing > 0.08; swing *= 0.74) {
    wind(c.roll, way * swing, 5.5)
    way = -way
    yield wound(c.roll)
  }
  wind(c.roll, 0, 3)
  yield 250
}

function* recline(c: Critter): Act {
  wind(c.roll, (side() * FULL) / 4, 5)
  yield wound(c.roll)
  for (let taps = between(3, 7); taps > 0; taps--) {
    tap(c, pick([0, 3]))
    yield between(200, 450)
    tap(c)
    yield between(150, 400)
  }
  wind(c.roll, 0, 6)
  yield wound(c.roll)
  c.squash.speed = 80
  yield 250
}

/** Stiff as a board, all the way down. */
function* faint(c: Critter): Act {
  strike(c, { lids: 1.4, arms: 11, squash: -3 })
  yield 500
  strike(c, { lids: 0, arms: 5 })
  yield* beats(c, 2, 180, { lean: 5 }, { lean: -5 })
  c.lean.to = 0
  wind(c.roll, (side() * FULL) / 4, 4.5)
  yield wound(c.roll)
  c.squash.speed = 80
  yield between(900, 1900)
  c.lids.to = 1
  yield 400
  wind(c.roll, 0, 8)
  yield wound(c.roll)
  yield 250
}

/** Quite dead; one eye to see whether anybody minds; quite dead. */
function* playDead(c: Critter): Act {
  const way = side()
  wind(c.roll, way * Math.PI, 9)
  c.lids.to = 0
  yield wound(c.roll)
  yield between(900, 1800)
  c.lids.to = 1
  c.wink = pick([0, 1] as const)
  yield between(500, 1000)
  c.lids.to = 0
  yield between(500, 1000)
  c.wink = undefined
  c.lids.to = 1
  wind(c.roll, way * FULL, 12)
  yield wound(c.roll)
  yield* hop(c)
}

function* stargaze(c: Critter): Act {
  const way = side()
  wind(c.roll, way * Math.PI, 5)
  yield wound(c.roll)
  strike(c, { reach: 5 })
  for (let stars = between(3, 6); stars > 0; stars--) {
    look(c, between(-1.3, 1.3), between(0, 1.3))
    yield between(500, 1000)
  }
  wind(c.roll, way * FULL, 6)
  yield wound(c.roll)
  yield 200
}

function* tantrum(c: Critter): Act {
  const way = side()
  wind(c.roll, way * Math.PI, 10)
  yield wound(c.roll)
  c.isTrotting = true
  c.lids.to = 0
  yield* beats(c, between(8, 15), 80, { arms: [12, -4], reach: 4, squash: 3 }, { arms: [-4, 12], squash: -2 })
  c.isTrotting = false
  strike(c, { arms: 0, reach: 0, squash: 0 })
  yield 500
  wind(c.roll, chance(0.5) ? way * FULL : 0, 8)
  yield wound(c.roll)
  yield 200
}

function* headstand(c: Critter): Act {
  const way = side()
  strike(c, { arms: 14, reach: 3 })
  wind(c.roll, way * Math.PI, 6)
  yield wound(c.roll)
  c.stilts.to = 4
  for (let i = between(4, 9); i > 0; i--) {
    wind(c.roll, way * (Math.PI + between(-0.24, 0.24)), 1.3)
    yield 260
  }
  strike(c, { stilts: 0, arms: 0, reach: 0 })
  wind(c.roll, chance(0.5) ? way * FULL : 0, 8)
  yield wound(c.roll)
  if (chance(0.4)) yield* flop(c)
  else yield 250
}

function* handWalk(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  raise(c, 14)
  wind(c.roll, way * Math.PI, 7)
  yield wound(c.roll)
  yield* walk(c, goal, 22, 170, { arms: [15, 9], reach: 2 }, { arms: [9, 15] })
  wind(c.roll, way * FULL, 8)
  yield wound(c.roll)
  c.squash.speed = 90
  yield 250
}

function* headSpin(c: Critter): Act {
  const way = side()
  wind(c.roll, way * Math.PI, 9)
  yield wound(c.roll)
  strike(c, { reach: 5, stilts: 3 })
  wind(c.turn, FULL * Math.round(between(3, 6)), 16)
  yield wound(c.turn)
  strike(c, { reach: 0, stilts: 0 })
  wind(c.roll, way * FULL, 10)
  yield wound(c.roll)
  raise(c, 13)
  yield 550
}

function* sunbathe(c: Critter): Act {
  strike(c, { squash: 13, reach: 7, lids: 0 })
  yield between(1500, 3000)
  c.lids.to = 0.5
  yield 450
  c.lids.to = 0
  yield between(800, 1600)
}

/** Off in a moment, and up with a start: is he late for something? */
function* nap(c: Critter): Act {
  strike(c, { squash: 9, lids: 0 })
  for (let breaths = pick([1, 2, 3]); breaths > 0; breaths--) {
    yield 700
    toss(c, 'zed', c.x + 12, 2200)
    c.squash.to = 6
    yield 700
    c.squash.to = 10
  }
  strike(c, { lids: 1.4, squash: 0 })
  leap(c, 8)
  yield landed(c)
  yield* glance(c)
}

// ---- Out of shape.

/** In, and in, and in; and all out at once. */
function* puffUp(c: Critter): Act {
  for (let size = 1; size < 1.32; size += 0.05) {
    strike(c, { zoom: size, girth: (size - 1) * 20, lids: 1.2, reach: -2 })
    yield 170
  }
  yield 350
  strike(c, { zoom: 0.75, girth: -8, lids: 0, reach: 0 })
  for (let i = between(3, 6); i > 0; i--) yield* dash(c, elsewhere(c), 190)
  strike(c, { zoom: 1, girth: 0, lids: 1 })
  yield 450
}

function* shrink(c: Critter): Act {
  c.zoom.to = 0.45
  yield 600
  yield* scuttle(c, elsewhere(c), 45)
  yield* glance(c)
  c.zoom.to = 1
  c.squash.speed = -130
  yield 550
}

/** Legs, all of a sudden. */
function* longLegs(c: Critter): Act {
  c.stilts.to = 17
  yield 650
  yield* walk(c, elsewhere(c), 32, 300, { lean: 4 }, { lean: -4 })
  strike(c, { lean: 0, look: [0, 1.3] })
  yield 550
  c.stilts.to = 0
  c.squash.speed = 130
  yield 450
}

function* longArms(c: Critter): Act {
  strike(c, { reach: 14 })
  yield 500
  yield* beats(c, pick([1, 2, 3]), 270, { arms: [11, -4], lean: 3 }, { arms: [-4, 11], lean: -3 })
  strike(c, { reach: 0, arms: 0, lean: 0 })
  yield 350
}

const accordion: Move = c => beats(c, between(2, 4), 380, { squash: 14, girth: 5 }, { squash: -8, girth: -6 })

function* jelly(c: Critter): Act {
  for (let shoves = pick([1, 2, 3]); shoves > 0; shoves--) {
    c.squash.speed = between(220, 320) * side()
    c.lean.speed = between(160, 260) * side()
    c.girth.speed = between(120, 220)
    yield between(450, 800)
  }
}

/** Pulled out one way, until it lets him go. */
function* rubberBand(c: Critter): Act {
  const way = roomier(c)
  for (let pull = 0; pull <= 24; pull += 3) {
    strike(c, turned(way, { girth: pull, lean: pull / 5, squash: pull / 7, look: [1, 0], reach: [0, pull / 4] }))
    yield 90
  }
  yield 350
  strike(c, { girth: -12, squash: -3, lean: 0, reach: 0 })
  c.goal = within(c, c.x + way * 50)
  c.pace = 240
  yield () => c.x === c.goal
  c.girth.to = 0
  c.girth.speed = 160
  yield 600
}

/** Like a telephone on a table. */
function* buzz(c: Critter): Act {
  const way = side()
  for (let rings = pick([2, 3]); rings > 0; rings--) {
    for (let i = 0; i < 12; i++) {
      c.lean.at = i % 2 ? 2 : -2
      c.x = within(c, c.x + way * 0.6)
      c.goal = c.x
      yield 40
    }
    yield between(250, 500)
  }
}

function* wideStretch(c: Critter): Act {
  strike(c, { squash: 5, reach: -3, lids: 0 })
  yield 280
  strike(c, { girth: 9, reach: 9, squash: 2, arms: 3 })
  yield 350
  yield* beats(c, between(4, 7), 70, { lean: 1.4 }, { lean: -1.4 })
  strike(c, { girth: 0, reach: 0, lids: 1, lean: 0, squash: 0, arms: 0 })
  yield 450
}

// ---- Walls that are not there.

function* pushWall(c: Critter): Act {
  const way = side()
  yield* dash(c, way * Infinity, 90)
  strike(c, turned(way, { lean: 11, arms: [5, 9], reach: [0, 2], look: [1, 0] }))
  c.isTrotting = true
  yield* beats(c, between(5, 9), 130, { squash: 4 }, { squash: 6 })
  c.isTrotting = false
  strike(c, { lean: 0, lids: 0.5, arms: 0, reach: 0 })
  yield* beats(c, 3, 150, { squash: 4 }, { squash: 0 })
}

function* bonk(c: Critter): Act {
  const way = side()
  yield* dash(c, way * Infinity, 180)
  strike(c, { girth: -16, cross: 4, arms: 8 })
  c.girth.at = -12
  c.goal = within(c, c.x - way * 15)
  c.pace = 90
  leap(c, 5)
  yield landed(c)
  strike(c, { girth: 0, arms: 0 })
  yield* beats(c, 3, 210, { lean: 6 }, { lean: -6 })
}

/** Up the side of the window, hand over hand, and down it rather faster. */
function* climb(c: Critter): Act {
  const way = side()
  yield* scuttle(c, way * Infinity, 90)
  for (let height = 3; height <= 27; height += 3) {
    wind(c.hover, height, 30)
    strike(c, turned(way, height % 2 ? { arms: [2, 14], reach: [0, 1], lean: 5, look: [0, -1] } : { arms: [8, 4], lean: 2 }))
    yield 175
  }
  strike(c, { lids: 1.4, look: [0, 1.2], lean: 0 })
  yield 450
  drop(c)
  yield landed(c)
  if (chance(0.5)) yield* flop(c)
  else yield 300
}

function* rubBack(c: Critter): Act {
  const way = side()
  yield* scuttle(c, way * Infinity, 80)
  strike(c, turned(way, { lids: 0, lean: 4 }))
  yield* beats(c, between(4, 8), 170, { squash: 8 }, { squash: -5 })
}

// ---- Games.

/** Counts to three with his back turned; coming, ready or not. */
function* seek(c: Critter): Act {
  wind(c.turn, Math.PI, 9)
  yield wound(c.turn)
  yield* beats(c, 3, 280, { squash: 5 }, { squash: 0 })
  wind(c.turn, FULL, 10)
  yield wound(c.turn)
  for (let places = pick([2, 3]); places > 0; places--) {
    yield* dash(c, elsewhere(c), 130)
    look(c, side(), pick([-1, 0, 1]))
    yield between(250, 500)
  }
}

/** Nobody move. */
function* freeze(c: Critter): Act {
  strike(c, {
    lean: between(-10, 10),
    squash: between(-6, 9),
    arms: [between(-3, 15), between(-3, 15)],
    reach: [between(0, 7), between(0, 7)],
    look: [between(-1.2, 1.2), between(-1, 1)],
    feet: pick([[0, 0, 0, 0], [5, 0, 0, 0], [0, 0, 0, 5]] as const),
  })
  yield between(1400, 2800)
  relax(c)
  c.squash.speed = 100
  yield 300
}

function* tailChase(c: Critter): Act {
  const way = side()
  const middle = c.x
  c.pace = 95
  for (let i = 0; i < 30; i++) {
    c.goal = within(c, middle + way * 9 * Math.sin(i * 0.8))
    if (isWound(c.turn)) wind(c.turn, way * FULL, 9)
    yield 70
  }
  c.goal = c.x
  yield* beats(c, 2, 190, { lean: 6 }, { lean: -6 })
}

function* rumpShake(c: Critter): Act {
  wind(c.turn, Math.PI, 10)
  yield wound(c.turn)
  yield* beats(c, between(4, 9), 125, { lean: 7, squash: 4 }, { lean: -7, squash: 4 })
  strike(c, { lean: 0, squash: 0 })
  wind(c.turn, FULL, 10)
  yield wound(c.turn)
  if (chance(0.5)) yield* wink(c)
}

/** What was that? */
function* lookBehind(c: Critter): Act {
  for (let times = pick([1, 1, 2]); times > 0; times--) {
    strike(c, { lids: 1.3, squash: -2 })
    yield 320
    wind(c.turn, Math.PI, 14)
    yield wound(c.turn)
    yield between(400, 900)
    wind(c.turn, FULL, 14)
    yield wound(c.turn)
    yield between(300, 600)
  }
}

function* eat(c: Critter): Act {
  strike(c, { look: [0, 1.2], arms: 6, reach: -4, squash: 2 })
  yield 300
  yield* beats(c, between(6, 11), 105, { squash: 6 }, { squash: 1 })
  // And a round belly to show for it.
  strike(c, { lids: 0, squash: 2, girth: 9, look: [0, 0], arms: 0, reach: 0 })
  yield between(700, 1200)
}

function* burp(c: Critter): Act {
  strike(c, { girth: 10, squash: 1, lids: 0.6 })
  yield between(600, 1000)
  strike(c, { girth: 0, lids: 1.4 })
  leap(c, 4)
  yield landed(c)
  yield 300
  yield* glance(c)
}

/** Is that rain? It is; run. */
function* rain(c: Critter): Act {
  strike(c, turned(side(), { look: [0.5, -1.3], arms: [0, 5], reach: [0, 9] }))
  yield between(800, 1400)
  strike(c, { lids: 1.3, arms: 15, reach: -1 })
  yield 260
  yield* dash(c, elsewhere(c), 130)
  strike(c, { squash: 10, lids: 0.5 })
  yield between(700, 1200)
}

// ---- Dances.

/** No springs in him at all: every pose is simply there. */
function* robot(c: Critter): Act {
  for (let i = between(8, 14); i > 0; i--) {
    strike(c, {
      lean: pick([-7, 0, 7]),
      arms: [pick([-4, 4, 13]), pick([-4, 4, 13])],
      reach: pick([0, 0, 5]),
      look: [pick([-1, 0, 1]), 0],
    })
    snap(c)
    yield pick([170, 340, 340])
  }
}

function* bodyWave(c: Critter): Act {
  for (let i = between(20, 36); i > 0; i--) {
    const swing = Math.sin(i * 0.45)
    strike(c, { lean: 9 * swing, squash: 4 * Math.sin(i * 0.9), arms: [5 + 8 * swing, 5 - 8 * swing], reach: 6 })
    yield 75
  }
}

function* disco(c: Critter): Act {
  let way = side()
  for (let bars = between(2, 4); bars > 0; bars--) {
    way = -way
    yield* beats(c, 3, 180, turned(way, { arms: [-4, 15], reach: [2, 7], lean: 6, look: [1, -1] }), turned(way, { arms: [-1, 3], reach: [0, 0], lean: -1, look: [0, 0] }))
  }
}

function* canCan(c: Critter): Act {
  strike(c, { arms: 5, reach: 8 })
  for (let i = Math.round(between(6, 12)); i > 0; i--) {
    strike(c, turned(i % 2 ? 1 : -1, { feet: [6, 6, 0, 0], lean: 5 }))
    leap(c, 3.5)
    yield landed(c)
    yield 60
  }
}

function* tapDance(c: Critter): Act {
  strike(c, { arms: 3, reach: 5 })
  for (let i = between(16, 32); i > 0; i--) {
    tap(c, pick([0, 1, 2, 3, undefined]))
    c.lean.to = between(-2, 2)
    yield pick([70, 70, 140])
  }
  tap(c)
  strike(c, { arms: 13, reach: 3, lean: 0 })
  yield 500
}

function* ballet(c: Critter): Act {
  strike(c, { stilts: 6, arms: 15, reach: -2, lids: 0, squash: -4 })
  yield 450
  wind(c.turn, side() * FULL * pick([2, 3]), 5.5)
  yield wound(c.turn)
  strike(c, { stilts: 0, squash: 7, arms: -2, reach: 6 })
  yield 600
}

function* waltz(c: Critter): Act {
  let way = side()
  strike(c, { arms: 7, reach: 4, lids: 0.5 })
  c.pace = 28
  for (let bars = between(3, 6); bars > 0; bars--) {
    way = -way
    c.goal = within(c, c.x + way * 14)
    if (chance(0.4) && isWound(c.turn)) wind(c.turn, FULL, 9)
    for (const squash of [5, -3, -3]) {
      strike(c, { lean: way * 7, squash })
      yield 230
    }
  }
}

/** Never the same twice: he makes it up as he goes along. */
function* freestyle(c: Critter): Act {
  const beat = between(130, 260)
  for (let i = between(8, 16); i > 0; i--) {
    strike(c, {
      lean: between(-9, 9),
      squash: between(-6, 8),
      arms: [between(-4, 15), between(-4, 15)],
      reach: [between(-3, 8), between(-3, 8)],
      look: [between(-1, 1), between(-1, 1)],
      feet: pick([[0, 0, 0, 0], [5, 0, 0, 0], [0, 0, 0, 5], [5, 5, 0, 0], [0, 0, 5, 5]] as const),
    })
    if (chance(0.15) && isGrounded(c)) leap(c, between(4, 10))
    if (chance(0.1) && isWound(c.turn)) wind(c.turn, FULL, 14)
    yield beat
  }
}

// ---- Work: what he would be doing if he had the tools for it.

/** Along the line with both hands; ping; and back to the start of the next. */
function* typewriter(c: Critter): Act {
  for (let lines = between(2, 4); lines > 0; lines--) {
    for (let key = 0; key < 14; key++) {
      strike(c, { look: [key / 6 - 1.1, 0.6], arms: key % 2 ? [7, 0] : [0, 7], reach: -1, squash: 3 })
      c.squash.speed += 20
      yield between(55, 110)
    }
    strike(c, { arms: [1, 12], reach: [0, 10], lean: 6 })
    yield 190
    strike(c, { arms: [1, 8], reach: [0, -2], lean: -6, look: [-1.1, 0.6] })
    yield 220
    c.lean.to = 0
  }
}

/** A line, and another line, and a very firm full stop. */
function* scribble(c: Critter): Act {
  const way = side()
  for (let lines = pick([2, 3]); lines > 0; lines--) {
    for (let at = -3; at <= 11; at += 1.2) {
      strike(c, turned(way, { arms: [1, pick([1, 4, 7])], reach: [0, at], look: [1, 1], lean: at / 2 - 2 }))
      yield 70
    }
  }
  strike(c, turned(way, { arms: [1, 14], reach: [0, 6], lean: 0, squash: -3 }))
  yield 240
  strike(c, turned(way, { arms: [1, -4], squash: 5 }))
  c.squash.speed = 170
  yield 400
}

function* seal(c: Critter): Act {
  const way = side()
  for (let papers = between(3, 7); papers > 0; papers--) {
    strike(c, turned(way, { arms: [1, 15], reach: [0, 4], squash: -4, look: [1, 0.5] }))
    yield between(160, 280)
    strike(c, turned(way, { arms: [1, -4], squash: 4 }))
    c.squash.speed = 190
    yield between(150, 210)
  }
}

/** Tap, tap, tap; blows the dust away; tap, tap. */
function* chisel(c: Critter): Act {
  const way = side()
  for (let bits = pick([2, 3]); bits > 0; bits--) {
    strike(c, turned(way, { lean: 6, lids: 0.6, look: [1, 0.5], zoom: 1.08 }))
    yield* beats(c, between(4, 8), 90, turned(way, { arms: [3, 7], reach: [1, 4] }), turned(way, { arms: [3, 1] }))
    strike(c, { girth: 9, squash: -3 })
    yield 300
    strike(c, turned(way, { girth: -6, lean: 11, squash: 1 }))
    yield 340
    strike(c, { girth: 0, lean: 0 })
  }
}

/** A twist, another twist, and one more for luck. */
function* screw(c: Critter): Act {
  const way = side()
  strike(c, { squash: 5, arms: 3, reach: -2, look: [0, 1], lids: 0.7 })
  for (let twists = between(4, 8); twists > 0; twists--) {
    wind(c.turn, way * 1, 5)
    yield wound(c.turn)
    wind(c.turn, 0, 15)
    yield wound(c.turn)
    c.squash.speed += 60
    yield 100
  }
}

function* sew(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { squash: 5, lids: 0.6, look: [1, 1] }))
  for (let stitches = between(4, 7); stitches > 0; stitches--) {
    strike(c, turned(way, { arms: [2, 0], reach: [0, 0], lean: 4 }))
    yield 240
    strike(c, turned(way, { arms: [2, 15], reach: [0, 9], lean: -5 }))
    yield 380
  }
}

/** Up and down in long strokes, a step along, and up and down. */
function* paint(c: Critter): Act {
  const way = roomier(c)
  c.pace = 40
  for (let strokes = between(4, 7); strokes > 0; strokes--) {
    strike(c, turned(way, { arms: [0, 15], reach: [0, 7], squash: -5, stilts: 4, look: [1, -1] }))
    yield 310
    strike(c, turned(way, { arms: [0, -4], squash: 9, stilts: 0, look: [1, 1] }))
    yield 310
    c.goal = within(c, c.x + way * 5)
  }
  yield* inspect(c)
}

/** One on another on another; and nobody breathe. */
function* stack(c: Critter): Act {
  const way = side()
  for (const height of [0, 5, 10, 15]) {
    strike(c, turned(way, { arms: [-4, 0], reach: [7, 0], squash: 9, lean: -6, look: [-1, 1] }))
    yield 290
    strike(c, turned(way, { arms: [0, height], reach: [0, 8], squash: 4 - height / 2, lean: 4, look: [1, 1 - height / 7] }))
    yield 330
  }
  strike(c, turned(way, { arms: 0, reach: 0, lean: -6, lids: 1.3, look: [1, -1] }))
  yield 700
  if (chance(0.35)) yield* flop(c)
}

function* chop(c: Critter): Act {
  const way = side()
  c.pace = 12
  for (let cuts = Math.round(between(16, 32)); cuts > 0; cuts--) {
    strike(c, turned(way, { arms: [2, cuts % 2 ? 7 : -2], reach: [-2, 4], look: [1, 1], squash: 3 }))
    if (cuts % 4 === 0) c.goal = within(c, c.x - way * 2)
    yield 60
  }
  // And into the pot with it.
  strike(c, turned(way, { arms: [3, 8], reach: [0, 12], lean: 8 }))
  yield 400
}

const knead: Move = c =>
  beats(
    c,
    between(3, 6),
    between(230, 320),
    { lean: 6, squash: 10, arms: [2, -4], reach: [-2, 4], look: [0.6, 1] },
    { lean: 0, squash: 0, arms: 4 },
    { lean: -6, squash: 10, arms: [-4, 2], reach: [4, -2], look: [-0.6, 1] },
    { lean: 0, squash: 0, arms: 4 },
  )

/** Round and round until it squeaks. */
function* polish(c: Critter): Act {
  const way = side()
  c.zoom.to = 1.1
  for (let i = between(24, 46); i > 0; i--) {
    const across = Math.cos(i * 0.6)
    const up = Math.sin(i * 0.6)
    strike(c, turned(way, { arms: [2, 9 + 6 * up], reach: [0, 6 + 6 * across], lean: 4 * across, look: [across, -up] }))
    yield 60
  }
  strike(c, { lids: 0.5, lean: 0, look: [0, 0] })
  yield 550
}

/** Tink, tink, CLANG. */
function* anvil(c: Critter): Act {
  const way = side()
  for (let bars = between(3, 5); bars > 0; bars--) {
    yield* beats(c, 2, 110, turned(way, { arms: [0, 7], reach: [0, 5], look: [1, 1] }), turned(way, { arms: [0, 0] }))
    strike(c, turned(way, { arms: [0, 15], squash: -6, lean: -6 }))
    yield 330
    strike(c, turned(way, { arms: [0, -4], squash: 5, lean: 7 }))
    c.squash.speed = 220
    yield 280
    c.lean.to = 0
  }
}

/** All the way in, and all the way out, until it drops off. */
function* saw(c: Critter): Act {
  const way = side()
  const beat = between(130, 200)
  strike(c, turned(way, { squash: 3, look: [1, 1] }))
  yield* beats(c, between(5, 10), beat, turned(way, { arms: [2, 3], reach: [0, 13], lean: 6 }), turned(way, { reach: [0, -2], lean: -6 }))
  strike(c, turned(way, { arms: [2, -4], reach: [0, 5], look: [1, 1.3], lean: 5, squash: 7 }))
  yield 500
}

function* shovel(c: Critter): Act {
  const way = side()
  for (let loads = between(3, 5); loads > 0; loads--) {
    strike(c, turned(way, { squash: 9, lean: 8, arms: [-2, -4], reach: [0, 8], look: [1, 1] }))
    yield between(280, 420)
    strike(c, turned(way, { squash: -5, lean: -10, arms: [14, 8], reach: [7, -2], look: [-1, -1] }))
    yield between(240, 360)
  }
}

/** Round goes the handle, and he goes up and down with it. */
function* crank(c: Critter): Act {
  const way = side()
  const speed = between(0.5, 0.95)
  for (let i = between(26, 46); i > 0; i--) {
    const up = Math.sin(i * speed)
    strike(c, turned(way, { arms: [1, 5 + 9 * up], reach: [0, 6 + 6 * Math.cos(i * speed)], squash: 2 - 5 * up, lean: 4 }))
    yield 55
  }
}

function* pump(c: Critter): Act {
  const way = side()
  const up = turned(way, { arms: 14, reach: [-2, 7], squash: -7, lean: 3 })
  yield* beats(c, between(4, 8), between(180, 260), up, turned(way, { arms: -4, reach: [-2, 7], squash: 11, lean: 6 }))
}

/** The whole of him rattling, and a little lower every time. */
function* drill(c: Critter): Act {
  for (let holes = pick([2, 3]); holes > 0; holes--) {
    strike(c, { arms: -3, reach: -1, lids: 0.5 })
    c.sink.to = 5
    for (let i = Math.round(between(14, 28)); i > 0; i--) {
      c.lean.at = i % 2 ? 2.4 : -2.4
      c.squash.at = i % 2 ? 7 : 3
      yield 40
    }
    c.sink.to = 0
    strike(c, { squash: -3, lids: 1 })
    yield 240
    yield* scuttle(c, c.x + roomier(c) * 12, 60)
  }
}

/** Uphill; and down the other side, look, no hands. */
function* pedal(c: Critter): Act {
  const way = side()
  wind(c.hover, 5, 30)
  c.isTrotting = true
  for (let i = 0; i < 18; i++) {
    strike(c, turned(way, { arms: 6, reach: [-3, 3], lean: 5 + i / 3, squash: i % 2 ? 5 : 1, look: [1, 0] }))
    yield 130
  }
  c.isTrotting = false
  strike(c, turned(way, { lean: -7, arms: 15, reach: 2, squash: -2, feet: [3, 3, 5, 5] }))
  yield 800
  drop(c)
  yield landed(c)
  yield 200
}

function* rowBoat(c: Critter): Act {
  const way = side()
  c.pace = 20
  for (let strokes = between(4, 7); strokes > 0; strokes--) {
    strike(c, turned(way, { lean: 11, arms: 6, reach: 9, squash: 6 }))
    yield 430
    strike(c, turned(way, { lean: -9, arms: 2, reach: -3, squash: 0 }))
    c.goal = within(c, c.x - way * 5)
    yield 430
  }
}

const bellows: Move = c =>
  beats(c, between(4, 7), between(230, 330), { girth: 13, reach: 5, squash: -3, arms: 4 }, { girth: -14, reach: -3, squash: 5, arms: 4 })

/** A pot as big as he is. */
function* stir(c: Critter): Act {
  const way = side()
  for (let i = between(28, 50); i > 0; i--) {
    const across = Math.cos(way * i * 0.5)
    const up = Math.sin(way * i * 0.5)
    strike(c, { arms: 6 + 5 * up, reach: [2 - 6 * across, 2 + 6 * across], lean: 8 * across, squash: 3 + 3 * up, look: [across, 1] })
    yield 65
  }
}

/** Up it goes; and, with any luck, back into the pan. */
function* wok(c: Critter): Act {
  const way = side()
  for (let tosses = between(3, 5); tosses > 0; tosses--) {
    strike(c, turned(way, { arms: [0, 1], reach: [0, 10], lean: 5, squash: 5, look: [1, 0.5] }))
    yield 280
    strike(c, turned(way, { arms: [0, 9], lean: -6, squash: -5, look: [1, -1.3] }))
    yield 340
    strike(c, turned(way, { arms: [0, 0], look: [1, 0.8], lean: 4, squash: 4 }))
    yield 180
  }
  if (chance(0.35)) {
    strike(c, turned(way, { look: [1, 1.3], lean: 9, lids: 1.4 }))
    yield 750
  }
}

/** Up, a few taps at something, and down. */
function* ladder(c: Critter): Act {
  const rung = (n: number) => {
    wind(c.hover, n * 5, 40)
    strike(c, turned(n % 2 ? 1 : -1, { arms: [3, 14], feet: [4, 0, 0, 0], lean: 3, look: [0, 0] }))
  }
  for (const n of [1, 2, 3, 4, 5]) {
    rung(n)
    yield 220
  }
  const way = side()
  strike(c, { feet: [0, 0, 0, 0] })
  yield* beats(c, between(3, 6), 120, turned(way, { arms: [3, 15], reach: [0, 4], look: [1, -1] }), turned(way, { arms: [3, 6] }))
  c.reach[0].to = 0
  c.reach[1].to = 0
  for (const n of [4, 3, 2, 1, 0]) {
    rung(n)
    yield 180
  }
}

const sweep: Move = c =>
  walk(c, elsewhere(c), 22, 220, { arms: -3, reach: [11, -2], lean: -7, look: [-1, 1] }, { reach: [-2, 11], lean: 7, look: [1, 1] })

/** Down on the cloth, and off from one end to the other. */
function* mop(c: Critter): Act {
  strike(c, { squash: 12, arms: -4, reach: 4 })
  yield 260
  for (let lengths = between(3, 6); lengths > 0; lengths--) {
    const goal = within(c, roomier(c) * Infinity)
    c.lean.to = Math.sign(goal - c.x) * -6
    yield* dash(c, goal, 100)
    yield 90
  }
}

/** Part of the machine: the same four moves, to the tick. */
function* machine(c: Critter): Act {
  const way = side()
  const tick = pick([170, 230])
  const poses: Pose[] = [{ arms: [0, 6], reach: [0, 13] }, { reach: [0, -2] }, { arms: [0, -3], squash: 9 }, { arms: 0, reach: 0, squash: 0 }]
  for (let rounds = between(3, 6); rounds > 0; rounds--) {
    for (const pose of poses) {
      strike(c, turned(way, pose))
      snap(c)
      yield tick
    }
  }
}

/** Something heavy on the other end of a rope. */
function* heave(c: Critter): Act {
  const way = -roomier(c)
  c.pace = 40
  for (let pulls = between(4, 7); pulls > 0; pulls--) {
    strike(c, turned(way, { arms: [2, 5], reach: [0, 14], lean: 7, squash: 2, look: [1, 0] }))
    yield 270
    strike(c, turned(way, { arms: [2, 3], reach: [0, -2], lean: -11, squash: 7 }))
    c.goal = within(c, c.x - way * 5)
    yield between(270, 430)
  }
}

/** Shoulder to it, all the way across; then he dusts off his hands. */
function* haul(c: Critter): Act {
  const goal = elsewhere(c)
  const way = Math.sign(goal - c.x)
  yield* walk(c, goal, 15, 150, turned(way, { lean: 12, squash: 5, arms: [6, 10], reach: [-2, 2] }), turned(way, { lean: 10, squash: 8 }))
  strike(c, { lean: 0, squash: -2 })
  yield* beats(c, 3, 110, { arms: 9, reach: 4 }, { arms: 9, reach: -4 })
}

/** Overhead, there; and back for the next. */
function* carry(c: Critter): Act {
  for (let loads = pick([1, 2, 2]); loads > 0; loads--) {
    strike(c, { squash: 11, arms: -4 })
    yield 330
    strike(c, { squash: 2, arms: 15, reach: -1 })
    yield 280
    yield* walk(c, elsewhere(c), 30, 170, { lean: 4 }, { lean: -4 })
    strike(c, { squash: 11, arms: -4, lean: 0 })
    yield 330
    strike(c, { squash: 0, arms: 0, reach: 0 })
    yield 200
  }
}

/** Heels dug in, a bit this way, a bit that; and then it lets go. */
function* tugOfWar(c: Critter): Act {
  const way = side()
  c.pace = 45
  c.isTrotting = true
  strike(c, turned(way, { lean: -12, squash: 5, arms: [3, 5], reach: [-2, 10], look: [1, 0] }))
  for (let pulls = between(4, 8); pulls > 0; pulls--) {
    c.goal = within(c, c.x + side() * between(4, 10))
    c.squash.speed += 60
    yield between(260, 460)
  }
  c.isTrotting = false
  c.goal = within(c, c.x - way * 18)
  c.pace = 130
  yield* flop(c)
}

/** It will not come; it will not come; it will not come; it came. */
function* uproot(c: Critter): Act {
  for (let tries = between(2, 4); tries > 0; tries--) {
    strike(c, { squash: 11, arms: -4, stilts: 0, look: [0, 1], lids: 1 })
    yield 340
    strike(c, { squash: -3, stilts: 5, lids: 0 })
    yield* beats(c, 4, 70, { lean: 1.8 }, { lean: -1.8 })
  }
  const way = roomier(c)
  strike(c, { arms: 14, squash: 0, stilts: 0, lids: 1.4, lean: 0 })
  c.goal = within(c, c.x + way * 16)
  c.pace = 45
  wind(c.roll, way * FULL, FULL / leap(c, 17))
  yield () => isGrounded(c) && isWound(c.roll)
  yield 500
}

/** It will shut if he sits on it. */
function* pack(c: Critter): Act {
  wind(c.hover, 11, 80)
  yield 320
  for (const height of [8, 5, 2, 0]) {
    strike(c, { squash: 0, arms: 7 })
    leap(c, 6)
    yield landed(c)
    wind(c.hover, height, 60)
    strike(c, { squash: 9, arms: 0 })
    yield 230
  }
  strike(c, { squash: 0 })
  yield* beats(c, 2, 120, { arms: 9, reach: 4 }, { arms: 9, reach: -4 })
}

function* shakeRug(c: Critter): Act {
  yield* beats(c, between(4, 7), 130, { arms: 15, reach: 8, squash: -5 }, { arms: 0, reach: 8, squash: 4 })
  strike(c, { arms: 0, reach: 0, squash: 0 })
  if (chance(0.5)) yield* sneeze(c)
}

function* measure(c: Critter): Act {
  const way = side()
  strike(c, { arms: 5, reach: 1 })
  yield 200
  for (let span = 2; span <= 14; span += 2) {
    strike(c, turned(way, { reach: [1, span], look: [1, 0] }))
    yield 90
  }
  yield 350
  look(c, -way)
  yield 450
  look(c, way)
  yield 350
  yield* nod(c)
}

/** You, stop; and you, this way. */
function* direct(c: Critter): Act {
  for (let cars = between(2, 4); cars > 0; cars--) {
    const way = side()
    strike(c, turned(way, { arms: [2, 5], reach: [-2, 13], look: [1, 0], squash: -4 }))
    yield between(450, 750)
    yield* beats(c, 3, 140, turned(way, { arms: [13, 4], reach: [4, -2], look: [-1, 0] }), turned(way, { arms: [6, 4], reach: [8, -2] }))
  }
}

/** Everything at once. */
function* frantic(c: Critter): Act {
  for (let jobs = between(3, 6); jobs > 0; jobs--) {
    yield* dash(c, elsewhere(c), between(120, 175))
    const way = side()
    yield* beats(c, 2, 85, turned(way, { arms: [2, 13], reach: [0, 6], look: [1, 0] }), turned(way, { arms: [2, -3] }))
    strike(c, { arms: 0, reach: 0 })
  }
}

/** Wound up tight, and off he goes until it runs down. */
function* clockwork(c: Critter): Act {
  for (let i = 1; i <= 6; i++) {
    c.squash.to = i * 1.3
    wind(c.turn, 0.9, 9)
    yield wound(c.turn)
    wind(c.turn, 0, 22)
    yield wound(c.turn)
    yield 70
  }
  c.squash.to = 0
  for (let pace = 180; pace > 22; pace *= 0.68) yield* dash(c, elsewhere(c), pace)
  strike(c, { lean: 4, lids: 0.5, arms: 3 })
  yield 700
}

// ---- Between one job and the next.

function* wipeBrow(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { arms: [-3, 11], reach: [0, -3], lids: 0, squash: 2 }))
  yield 320
  strike(c, turned(way, { arms: [-3, 11], reach: [0, 9], lean: 5 }))
  yield 280
  strike(c, { arms: -4, reach: 0, lean: 0, squash: 8, lids: 0.5 })
  yield between(400, 750)
}

/** Careful, it's hot; careful; and wide awake. */
function* sip(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { arms: [0, 7], reach: [0, -3], look: [0.5, 1] }))
  yield 450
  strike(c, turned(way, { arms: [0, 10], lean: -8, lids: 0, squash: -3 }))
  yield between(600, 1000)
  strike(c, turned(way, { arms: [0, 2], reach: [0, 3], lean: 0, lids: 1.4 }))
  yield* shiver(c)
  yield 300
}

function* fistPump(c: Critter): Act {
  const way = side()
  for (let times = pick([1, 2, 3]); times > 0; times--) {
    strike(c, turned(way, { arms: [2, 15], reach: [0, 2], squash: -6, lids: 1 }))
    yield 230
    strike(c, turned(way, { arms: [2, 1], reach: [0, -2], squash: 8, lids: 0 }))
    c.squash.speed = 160
    yield 330
  }
}

/** Neck one way, neck the other, knuckles, and in. */
function* limber(c: Critter): Act {
  for (const way of [1, -1]) {
    strike(c, turned(way, { lean: 8, lids: 0 }))
    yield 320
    c.lean.speed += way * 150
    yield 150
  }
  strike(c, { lean: 0, arms: 7, reach: 6 })
  yield 260
  strike(c, { reach: -4, squash: 2 })
  yield 220
  strike(c, { reach: 9, arms: 5, lids: 1, squash: -2 })
  yield 300
}

// ---- More ways of thinking.

function* chin(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { arms: [1, 6], reach: [0, -3], lean: 5, squash: 4, look: [-0.5, -1] }))
  yield between(800, 1600)
  look(c, way * 0.7, -1)
  yield between(500, 1000)
}

/** Firstly; and then; and furthermore. */
function* tally(c: Critter): Act {
  const way = side()
  const points = pick([3, 4])
  for (let point = 1; point <= points; point++) {
    strike(c, turned(way, { arms: [0, point * 3.7], reach: [0, 5], look: [1, 0.4 - point / 3] }))
    c.squash.speed += 80
    yield between(380, 560)
  }
  strike(c, { arms: 0, reach: 0, look: [0, 0] })
  yield 200
  yield* pick([nod, shakeHead, shrug])(c)
}

/** This; or that; or this; or that. */
function* weigh(c: Critter): Act {
  let way = side()
  for (let swing = 1; swing > 0.18; swing *= 0.74) {
    way = -way
    strike(c, turned(way, { arms: [5 + 10 * swing, 5 - 9 * swing], reach: 6, lean: 6 * swing, look: [1, 0.6] }))
    yield 420
  }
  yield* pick([nod, shakeHead, shrug])(c)
}

function* daydream(c: Critter): Act {
  strike(c, { lids: 0.5, look: [0, -1] })
  wind(c.hover, 8, 6)
  for (let i = between(4, 7); i > 0; i--) {
    c.lean.to = c.lean.to > 0 ? -6 : 6
    yield 620
  }
  c.lids.to = 1.4
  yield 220
  drop(c)
  yield landed(c)
  yield 300
}

/** Harder, and harder, until the lid comes off. */
function* overheat(c: Critter): Act {
  strike(c, { look: [0, -1], lids: 0.6 })
  for (let i = 1; i <= 24; i++) {
    c.lean.at = (i % 2 ? 1 : -1) * i * 0.12
    strike(c, { squash: i * 0.35, girth: i * 0.45 })
    yield 70
  }
  strike(c, { squash: -6, girth: -5, lids: 1.4, arms: 13 })
  leap(c, 13)
  yield landed(c)
  strike(c, { squash: 9, girth: 0, lids: 0.5, arms: -3 })
  yield 900
}

function* facepalm(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { arms: [0, 13], reach: [0, 5], lids: 1.2, squash: -2 }))
  yield 240
  strike(c, turned(way, { arms: [0, 7], reach: [0, -4], lids: 0, squash: 7, lean: -3 }))
  c.squash.speed = 90
  yield between(700, 1200)
  yield* beats(c, 2, 170, { lean: 4 }, { lean: -4 })
}

/** Round and round on the carpet, now nearer, now further off. */
function* circles(c: Critter): Act {
  const middle = c.x
  const way = side()
  c.pace = 32
  for (let i = 0; i < 30; i++) {
    c.goal = within(c, middle + way * 13 * Math.sin(i * 0.42))
    c.zoom.to = 1 + 0.16 * Math.cos(i * 0.42)
    look(c, Math.sign(c.goal - c.x), 0.8)
    yield 110
  }
}

/** Hello? Anybody in there? */
function* rap(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { look: [1, -1], lean: -3 }))
  for (let knocks = pick([2, 3]); knocks > 0; knocks--) {
    yield* beats(c, 3, 75, turned(way, { arms: [0, 15], reach: [0, -2] }), turned(way, { arms: [0, 10], reach: [0, 1] }))
    yield between(350, 650)
  }
}

/** He has it! He had it. */
function* almost(c: Critter): Act {
  strike(c, turned(side(), { lids: 1.4, squash: -5, look: [0, -1], arms: [0, 15] }))
  yield between(600, 1000)
  strike(c, { lids: 0.8, arms: 5, squash: 0, look: [1, -0.5] })
  yield 380
  strike(c, { arms: -4, squash: 9, lids: 0.5, look: [0, 1] })
  yield 950
}

function* mutter(c: Critter): Act {
  for (let i = Math.round(between(14, 30)); i > 0; i--) {
    strike(c, { squash: i % 2 ? 3 : 0, lean: between(-3, 3) })
    if (i % 4 === 0) look(c, pick([-1, 0, 1]), pick([0, 1]))
    yield 95
  }
}

/** Works it out on the air. */
function* sketch(c: Critter): Act {
  const way = side()
  for (let i = between(26, 42); i > 0; i--) {
    const across = Math.sin(i * 0.35)
    const up = Math.sin(i * 0.7)
    strike(c, turned(way, { arms: [0, 8 + 7 * up], reach: [0, 6 + 7 * across], look: [0.6 + 0.7 * across, -up], lean: 3 * across }))
    yield 75
  }
  yield* squint(c)
}

/** Heads he does, tails he does. */
function* coin(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { arms: [0, 2], reach: [0, 5], look: [1, 0.5], squash: 3 }))
  yield 300
  strike(c, turned(way, { arms: [0, 11], look: [0.7, -1.4], squash: -4 }))
  yield 500
  strike(c, turned(way, { arms: [0, 3], look: [1, 0.8], squash: 3 }))
  yield 580
  yield* pick([nod, shakeHead, aha, sigh])(c)
}

function* rockHeels(c: Critter): Act {
  let way = side()
  strike(c, { reach: -4, look: [0, -1] })
  for (let i = between(4, 8); i > 0; i--) {
    way = -way
    wind(c.roll, way * 0.2, 1.5)
    yield 340
  }
  wind(c.roll, 0, 2)
  yield 250
}

/** Head further and further on one side, until the rest of him follows. */
function* tipOver(c: Critter): Act {
  const way = side()
  look(c, way, -1)
  for (let angle = 0.1; angle < 0.75; angle += 0.09) {
    wind(c.roll, way * angle, 1.2)
    yield 180
  }
  c.lids.to = 1.4
  wind(c.roll, (way * FULL) / 4, 7)
  yield wound(c.roll)
  c.squash.speed = 90
  yield between(700, 1200)
  wind(c.roll, 0, 7)
  yield wound(c.roll)
  yield 250
}

const twiddle: Move = c => beats(c, between(8, 16), 95, { arms: [3, 8], reach: -2, look: [0, -1] }, { arms: [8, 3], reach: -2 })

/** Up on something, with his legs swinging. */
function* swingLegs(c: Critter): Act {
  wind(c.hover, 10, 60)
  strike(c, { squash: 3, arms: -2 })
  for (let i = Math.round(between(7, 13)); i > 0; i--) {
    strike(c, i % 2 ? { feet: [4, 0, 4, 0], lean: 3 } : { feet: [0, 4, 0, 4], lean: -3 })
    if (i % 4 === 0) look(c, pick([-1, 0, 1]), -1)
    yield 260
  }
  drop(c)
  yield landed(c)
  yield 250
}

/** Round and round, in a chair that is not there. */
function* swivel(c: Critter): Act {
  strike(c, { squash: 6, stilts: -3, look: [0, -1] })
  wind(c.turn, side() * FULL * pick([2, 3]), 4)
  yield wound(c.turn)
  yield 300
}

// ---- More ways of looking for something.

function* binoculars(c: Critter): Act {
  const way = side()
  strike(c, { arms: 9, reach: -3, lids: 1.3, stilts: 4 })
  for (let i = -4; i <= 4; i++) {
    strike(c, { lean: way * i * 2.2, look: [(way * i) / 3.5, -0.3] })
    yield 230
  }
  if (chance(0.5)) {
    strike(c, { lean: way * 12, zoom: 1.12 })
    yield 600
  }
}

/** Left to right, down a line, left to right. */
function* readLines(c: Critter): Act {
  const lines = pick([3, 4, 5])
  c.squash.to = 1
  for (let line = 0; line < lines; line++) {
    for (let at = -1.3; at <= 1.3; at += 0.3) {
      look(c, at, line * 0.5 - 1.1)
      yield 75
    }
  }
  yield* pick([nod, turnPage, turnPage, squint])(c)
}

function* turnPage(c: Critter): Act {
  strike(c, { arms: [0, 8], reach: [0, 13], lean: 6, look: [1, 0] })
  yield 290
  strike(c, { arms: [0, 15], reach: [0, 1], lean: 0, look: [0, -0.6] })
  yield 180
  strike(c, { arms: [14, 0], reach: [1, 0] })
  yield 150
  strike(c, { arms: [3, 0], reach: [13, 0], lean: -6, look: [-1, 0.4] })
  yield 330
}

/** Through the whole pile, a page at a time. */
function* leaf(c: Critter): Act {
  const way = side()
  c.squash.to = 3
  for (let pages = between(8, 16); pages > 0; pages--) {
    strike(c, turned(way, { arms: [1, 2], reach: [0, 9], look: [1, 1] }))
    yield 85
    strike(c, turned(way, { arms: [1, 10], reach: [0, -2], look: [-0.4, 1] }))
    yield between(75, 150)
  }
  strike(c, turned(way, { lids: 0.6, lean: 7, look: [0.6, 1] }))
  yield 600
}

/** Not that; not that either; how did that get in here? */
function* rummage(c: Critter): Act {
  const way = side()
  for (let things = between(3, 6); things > 0; things--) {
    yield* beats(c, 2, 85, { squash: 10, lean: 0, reach: 0, arms: [7, -3], look: [0, 1.3] }, { squash: 8, arms: [-3, 7] })
    strike(c, turned(way, { squash: -2, arms: [15, 0], reach: [6, 0], lean: -9, look: [-1, -1] }))
    yield 260
  }
}

function* liftRug(c: Critter): Act {
  const way = side()
  strike(c, turned(way, { squash: 11, arms: [0, -4], reach: [0, 9], lean: 7, look: [1, 1] }))
  yield 430
  strike(c, turned(way, { arms: [0, 7], squash: 10 }))
  yield between(500, 950)
  strike(c, turned(way, { arms: [0, -4] }))
  yield 230
  strike(c, { squash: 0, reach: 0, arms: 0 })
  yield* shakeHead(c)
}

/** One arm out, and slowly round. */
function* radar(c: Critter): Act {
  strike(c, { reach: [-5, 14], arms: 8, lids: 1.2 })
  wind(c.turn, FULL * pick([1, 2]), 2.8)
  while (!isWound(c.turn)) {
    c.squash.speed += 55
    yield 460
  }
  yield 250
}

/** The beam goes one way, then the other, and lights on something. */
function* torch(c: Critter): Act {
  let way = side()
  for (let looks = between(2, 5); looks > 0; looks--) {
    way = -way
    const height = pick([1, 6, 12])
    strike(c, turned(way, { arms: [0, height], reach: [0, 13], lean: 5, look: [1, 0.7 - height / 8] }))
    yield between(380, 650)
  }
  strike(c, { lids: 1.4, squash: -4, arms: 11, reach: 3, lean: 0 })
  leap(c, 5)
  yield landed(c)
  yield 400
}

/** Nose right up against it. */
function* examine(c: Critter): Act {
  strike(c, { zoom: 1.3, lids: 0.6, squash: 4 })
  yield 450
  c.pace = 11
  for (let looks = pick([2, 3]); looks > 0; looks--) {
    c.goal = within(c, c.x + side() * 9)
    look(c, Math.sign(c.goal - c.x), 1)
    yield () => c.x === c.goal
    yield 260
  }
}

/** Ear to the floor; and off after it. */
function* listen(c: Critter): Act {
  c.lids.to = 0
  wind(c.roll, (side() * FULL) / 4, 4)
  yield wound(c.roll)
  yield between(900, 1700)
  c.lids.to = 1.4
  yield 380
  wind(c.roll, 0, 9)
  yield wound(c.roll)
  yield* dash(c, elsewhere(c), 130)
  yield 200
}

/** Hollow? */
function* knockWall(c: Critter): Act {
  const way = side()
  yield* dash(c, way * Infinity, 75)
  for (const height of [2, 8, 14]) {
    yield* beats(c, 2, 90, turned(way, { arms: [0, height], reach: [0, 3], look: [1, 0], lids: 1, lean: 0 }), turned(way, { reach: [0, -2] }))
    strike(c, turned(way, { lean: 9, lids: 0 }))
    yield 400
  }
}

/** He had it a moment ago. */
function* patDown(c: Critter): Act {
  let way = side()
  for (let pats = between(6, 12); pats > 0; pats--) {
    way = -way
    strike(c, turned(way, { arms: [1, pick([-3, 2, 7])], reach: [0, 5], look: [1, 1], lean: 2 }))
    yield 80
    c.reach[0].to = -4
    c.reach[1].to = -4
    yield between(80, 150)
  }
  strike(c, { lids: 1.4, arms: 7, reach: 5, look: [0, 0], lean: 0, squash: 2 })
  yield 650
}

/** Nothing; nothing; nothing; something! */
function* fish(c: Critter): Act {
  const way = roomier(c)
  strike(c, turned(way, { squash: 8, arms: [0, 8], reach: [0, 13], look: [1, 1] }))
  yield between(900, 2000)
  c.lids.to = 1.4
  yield* beats(c, 2, 100, turned(way, { arms: [0, 3] }), turned(way, { arms: [0, 8] }))
  strike(c, turned(way, { lean: -12, arms: [3, 14], reach: [0, 7], lids: 1 }))
  c.goal = within(c, c.x - way * 8)
  c.pace = 30
  yield* beats(c, 4, 95, { squash: 2 }, { squash: 7 })
  if (chance(0.5)) return yield* flop(c)
  strike(c, { lean: 0, arms: 14, reach: 2 })
  yield* hop(c, 9)
}

/** Both arms out in front of him, and they know the way. */
function* dowse(c: Critter): Act {
  strike(c, { arms: 4, reach: 10, lids: 0 })
  yield* walk(c, elsewhere(c), 16, 170, { arms: [6, 2] }, { arms: [2, 6] })
  yield* beats(c, 6, 60, { arms: -4, lean: 1.4 }, { arms: 3, lean: -1.4 })
  strike(c, { lids: 1.4, arms: -4, lean: 0, squash: 10, look: [0, 1.2] })
  yield 750
}

/** Missed; missed; got it. */
function* net(c: Critter): Act {
  for (let tries = pick([2, 3]); tries > 0; tries--) {
    c.goal = elsewhere(c)
    c.pace = 85
    const way = Math.sign(c.goal - c.x)
    strike(c, turned(way, { arms: [2, 15], reach: [0, 7], look: [1, -1] }))
    leap(c, between(9, 14))
    yield 190
    strike(c, turned(way, { arms: [2, -2], reach: [0, 10] }))
    yield landed(c)
    c.goal = c.x
    yield between(200, 400)
  }
  strike(c, { arms: 3, reach: -4, squash: 8, look: [0, 1] })
  yield 750
}

// ---- What he chooses from.

// The quiet ones come up more often: a pet that never stops is hard to work beside.
const QUIET: readonly Move[] = [
  ...[glance, tilt, drum, sit, tippyTap, wander, yawn, stretch, wave, stare, peekaboo, hiccups, sneeze, scratch, sway, pace],
  ...[wink, crossEyed, eyeRoll, slowBlink, squint, bugEyed, sideEye, nodOff, rubEyes, fly, birdwatch, nod, shakeHead, giggle],
  ...[shrug, shy, salute, point, beckon, proud, blowKiss, bow, aha, shiver, sigh, tiptoe, turnAbout, lookBehind, wideStretch],
  ...[loaf, turtle, roly, recline, stargaze, sunbathe, nap, meditate, balance, sneak, elevator, submarine, eat, burp, freeze],
  ...[sip, daydream, swingLegs, swivel, twiddle, rockHeels, coin, fish],
]
const LIVELY: readonly Move[] = [
  ...[pounce, hopscotch, moonwalk, burrow, dance, jacks, pushUps, trip, tumble, flip, twirl, dizzy, bellyUp, zoomies, flop, sulk],
  ...[headbang, laugh, clap, flex, hero, conduct, guitar, juggle, drumSolo, stamp, windmill, jog, lookOver, underneath],
  ...[squats, sideBends, march, waistTwists, kicks, box, barbell, jumpRope, trampoline, coil, lunges, hula],
  ...[crab, penguin, zombie, tightrope, limbo, sniff, inchworm, bunny, frog, slide, brake, ice, treadmill, headwind],
  ...[offstage, corner, tornado, crate, float, moonJump, rocket, skyfall, stairs, swim, dive, moles, dig, flutter, superman],
  ...[faint, playDead, tantrum, headstand, handWalk, headSpin, puffUp, shrink, longLegs, longArms, accordion, jelly, rubberBand, buzz],
  ...[pushWall, bonk, climb, rubBack, seek, tailChase, rumpShake, rain, net, clockwork],
  ...[robot, bodyWave, disco, canCan, tapDance, ballet, waltz, freestyle],
]
/** What can be done with nothing showing but the eyes. */
const PEEKS: readonly Move[] = [glance, glance, wink, slowBlink, sideEye, eyeRoll, bugEyed, crossEyed, birdwatch]

const MUSINGS: readonly Move[] = [
  ...[ponder, ponder, ponder, pace, pace, sway, scratch, scratch, drum, sit, aha, bellyUp],
  ...[squint, eyeRoll, headstand, stargaze, crossEyed, meditate, tilt, balance],
  ...[chin, chin, tally, tally, weigh, weigh, daydream, overheat, facepalm, circles, circles, rap, rap],
  ...[almost, almost, mutter, sketch, sketch, coin, rockHeels, tipOver, twiddle, twiddle, swingLegs, swivel, sip],
]

/** Between one job and the next, whatever the job. */
const BREATHERS: readonly Move[] = [inspect, inspect, hurry, wipeBrow, sip, fistPump, limber, frantic, nod, jog]
/** Making something: a file is being written or changed. */
const CRAFTS: readonly Move[] = [
  ...[typewriter, typewriter, typewriter, scribble, scribble, scribble, hammer, hammer, seal, seal, stamp, drumSolo],
  ...[chisel, chisel, screw, screw, sew, sew, paint, paint, stack, stack, chop, knead, polish, polish, anvil, measure, pack, sketch],
  ...BREATHERS,
]
/** Making something go: a command is running, or another tool is. */
const LABOURS: readonly Move[] = [
  ...[crank, crank, crank, pump, pump, saw, saw, shovel, shovel, drill, drill, pedal, pedal, rowBoat, bellows, bellows],
  ...[stir, stir, wok, wok, ladder, ladder, sweep, mop, machine, machine, heave, haul, haul, carry, tugOfWar, uproot, uproot],
  ...[shakeRug, direct, clockwork, hammer, pound, windmill, windmill, barbell, box, march, dig, squats, jacks, treadmill],
  ...BREATHERS,
]
const SEARCHES: readonly Move[] = [
  ...[peer, peer, peer, tiptoe, lookOver, underneath, underneath, turnAbout, burrow, glance],
  ...[sneak, sniff, squint, moles, submarine, longLegs, lookBehind, corner],
  ...[binoculars, binoculars, readLines, readLines, readLines, turnPage, leaf, leaf, rummage, rummage, liftRug, radar],
  ...[torch, torch, examine, examine, listen, knockWall, patDown, fish, dowse, net],
]
const PARTIES: readonly Move[] = [
  ...[twirl, flip, dance, jacks, tumble, hopscotch, zoomies, canCan, disco, headSpin, trampoline, robot, freestyle, tornado, clap],
]

// ---- What he does as long as something goes on.

/** The acts that take him away from his spot. */
const ROAMING: ReadonlySet<Move> = new Set([
  ...[wander, zoomies, moonwalk, hopscotch, tumble, trip, burrow, pounce, dance, pace, inspect, hurry, peer, underneath, lunges],
  ...[sneak, crab, penguin, zombie, tightrope, limbo, sniff, inchworm, bunny, frog, slide, brake, treadmill, headwind, offstage],
  ...[corner, tornado, crate, float, moonJump, skyfall, stairs, swim, dive, moles, submarine, superman, handWalk, puffUp, shrink],
  ...[longLegs, rubberBand, buzz, pushWall, bonk, climb, rubBack, seek, tailChase, rain, waltz, paint, chop, drill, rowBoat],
  ...[sweep, mop, heave, haul, carry, tugOfWar, uproot, frantic, clockwork, circles, examine, listen, knockWall, fish, dowse, net],
])

/** How long he rests, how long he pauses at work, how often one act follows straight on another, how often it is a quiet one. */
type Temper = { rest: Pair; pause: Pair; chains: number; quiet: number }

const CALM: Temper = { rest: [9_000, 22_000], pause: [2_500, 6_000], chains: 0, quiet: 1 }
const TEMPERS: Record<Energy, Temper> = {
  still: CALM, // never asked: he holds a pose instead
  calm: CALM,
  normal: { rest: [1_600, 7_500], pause: [60, 300], chains: 0.25, quiet: 0.6 },
  lively: { rest: [700, 3_200], pause: [40, 200], chains: 0.4, quiet: 0.35 },
  wild: { rest: [80, 700], pause: [0, 80], chains: 0.5, quiet: 0.15 },
}
const temperOf = (c: Critter) => TEMPERS[c.props.settings.energy]
const isCalm = (c: Critter) => c.props.settings.energy === 'calm'

/** One of them that he is allowed, but not what he has only just done. */
function choose(c: Critter, moves: readonly Move[]): Move {
  const allowed = c.props.settings.roams && !isCalm(c) ? moves : moves.filter(move => !ROAMING.has(move))
  // Barring more than this from a short list would leave him going round in a set order.
  const barred = c.recent.slice(0, Math.ceil(new Set(allowed).size / 6))
  const move = pick(allowed.filter(one => !barred.includes(one)))
  c.recent = [move, ...c.recent].slice(0, 15)

  return move
}

function* onAndOn(c: Critter, moves: readonly Move[]): Act {
  for (;;) {
    yield* choose(c, moves)(c)
    relax(c)
    if (isCalm(c)) strike(c, STILLS[c.doing])
    yield between(...temperOf(c).pause)
  }
}

/** Keeps to one pose for as long as it lasts. */
function* hold(c: Critter): Act {
  strike(c, STILLS[c.doing])
  for (;;) yield 10_000
}

const LOOPS: Record<Mode, Move> = {
  thinking: c => onAndOn(c, MUSINGS),
  typing: c => onAndOn(c, CRAFTS),
  running: c => onAndOn(c, LABOURS),
  searching: c => onAndOn(c, SEARCHES),

  *idle(c) {
    for (;;) {
      // Now one thing straight after another, now nothing for a good while.
      const { chains, quiet, rest } = temperOf(c)
      const restUntil = c.now + (chance(chains) ? between(80, 600) : between(...rest))
      yield () => c.pointer !== undefined || c.now > restUntil
      if (c.pointer) yield* heel(c)
      else if (c.isWatched && c.props.settings.plays) yield* choose(c, isDucking(c) ? PEEKS : chance(quiet) ? QUIET : LIVELY)(c)
      relax(c)
    }
  },

  /** He nods off, catches himself, nods off again, and then he is gone. */
  *asleep(c) {
    for (let nods = pick([1, 2, 2, 3]); nods > 0; nods--) {
      c.lids.to = 0.3
      c.squash.to = between(3, 7)
      c.lean.to = between(-4, 4)
      yield between(800, 1600)
      c.lids.to = 1
      c.squash.to = 0
      c.squash.speed = -110
      c.lean.to = 0
      yield between(400, 900)
    }
    c.lids.to = 0
    for (;;) {
      c.squash.to = 10
      yield between(1300, 1800)
      yield () => c.isWatched
      toss(c, 'zed', c.x + 12, 2600)
      c.squash.to = 7.5
      yield between(1300, 1800)
      if (chance(0.12)) {
        // Running in his dreams.
        c.isTrotting = true
        yield between(300, 700)
        c.isTrotting = false
      } else if (chance(0.06)) {
        wind(c.roll, side() * FULL, 5)
        yield () => isWound(c.roll)
      }
    }
  },
}

// ---- What he does once when something happens.

const REACTIONS: Record<Reaction, Move> = {
  *hello(c) {
    yield 420
    if (!c.props.isBusy) yield* choose(c, [wave, wave, bow, peekaboo, twirl, stare, salute, wink, blowKiss, clap])(c)
  },

  *done(c) {
    raise(c, ARMS_UP)
    yield* hop(c, 11)
    for (let i = isCalm(c) ? 2 : 0; i < 2; i++) {
      yield* choose(c, PARTIES)(c)
      relax(c)
    }
  },

  *oops(c) {
    raise(c, 11)
    leap(c, 4)
    yield () => isGrounded(c)
    yield* choose(c, [flop, flop, dizzy, tumble, shiver, faint, tantrum, shakeHead])(c)
  },

  sad: c => choose(c, [sigh, sulk])(c),

  *startled(c) {
    raise(c, ARMS_UP)
    c.lids.to = 1.4
    leap(c, 10)
    yield () => isGrounded(c)
    yield between(200, 500)
    relax(c)
    yield* choose(c, [glance, burrow, shiver, turtle, lookBehind])(c)
  },

  /** Pressed down like a cushion, and very pleased about it. */
  *petted(c) {
    c.lids.to = 0
    c.squash.speed = between(180, 260)
    for (let hearts = pick([1, 1, 2, 3]); hearts > 0; hearts--) toss(c, 'heart', c.x + between(-14, 14), between(1000, 1600))
    yield 260
    yield* choose(c, [snuggle, snuggle, bellyUp, melt, flip, jacks, jelly, giggle, shy, blowKiss, roly])(c)
  },

  wake: c => choose(c, [stretch, yawn, shiver])(c),

  /** Held up by the scruff, legs going, and not at all sure about it. */
  *held(c) {
    strike(c, { arms: 12, reach: 1, stilts: 4, lids: 1.3, squash: -3 })
    for (let way = side(); ; way = -way) {
      c.isTrotting = chance(0.6)
      strike(c, turned(way, { lean: 6, look: [0.6, pick([0, 1])] }))
      yield between(180, 420)
    }
  },

  *dropped(c) {
    c.lift = 7
    yield landed(c)
    yield 260
    yield* choose(c, [glance, shiver, shakeHead, nod])(c)
  },

  /** Something to say: out in the middle, and with his whole body. */
  *telling(c) {
    const middle = (c.props.columns * ACROSS) / 2
    if (c.props.settings.roams && Math.abs(middle - c.x) > 6) yield* scuttle(c, middle, 110)
    yield* beats(c, between(5, 9), 110, { squash: 3.5 }, { squash: -1 })
    strike(c, turned(side(), { squash: 0, arms: [0, 12], look: [0, -1] }))
    yield 800
  },
}

function play(c: Critter, doing: Mode | Reaction, act: Act): void {
  relax(c)
  c.doing = doing
  c.act = act
  c.wait = 0
}

function react(c: Critter, reaction: Reaction): void {
  c.stirredAt = c.now
  play(c, reaction, REACTIONS[reaction](c))
}

const modeOf = (c: Critter): Mode =>
  c.props.isBusy ? c.props.activity : c.props.settings.plays && c.now - c.stirredAt > DOZE_AFTER_MS ? 'asleep' : 'idle'

function decide(c: Critter): void {
  const { cue, isBusy, isHeld, saying, settings } = c.props
  const hasNewWork = isBusy && !c.wasBusy
  const rules = JSON.stringify(settings)

  c.wasBusy = isBusy
  if (isBusy) c.stirredAt = c.now
  if (rules !== c.rules) {
    // New rules hold from now, not from the next act.
    c.rules = rules
    c.pointer = undefined
    if (!(c.doing in REACTIONS)) c.act = undefined
  }
  if (isHeld !== c.wasHeld) {
    c.wasHeld = isHeld
    // In the hand he hangs in the middle of a patch of the smallest size.
    if (isHeld) c.x = HOME
    react(c, isHeld ? 'held' : 'dropped')
  }
  if (cue.seq !== c.seenCue) {
    c.seenCue = cue.seq
    if (settings.reacts && !isHeld) react(c, cue.kind)
  }
  if (saying !== c.told) {
    c.told = saying
    if (saying > 0 && settings.reacts && !(c.act && c.doing in REACTIONS)) react(c, 'telling')
  }

  const mode = modeOf(c)
  const isReacting = c.act !== undefined && c.doing in REACTIONS

  // A reaction is played to its end, but new work cuts a party short.
  if (isReacting && !(hasNewWork && c.doing === 'done')) return
  if (c.act && c.doing === mode) return
  if (c.doing === 'asleep' && mode === 'idle') react(c, 'wake')
  else play(c, mode, isBusy && !settings.works ? hold(c) : LOOPS[mode](c))
}

/** Goes on with the act in hand once what it waits for has come. */
function perform(c: Critter): void {
  const isWaiting = typeof c.wait === 'number' ? c.now < c.wait : !c.wait()
  if (!c.act || isWaiting) return

  const step = c.act.next()
  if (step.done) c.act = undefined
  else c.wait = typeof step.value === 'number' ? c.now + step.value : step.value
}

/** On top of the message box he can hide a line of text; he ducks until it has passed. */
const isDucking = (c: Critter) =>
  c.props.seat === 'ledge' && c.now < c.clearedAt && !(c.act && c.doing in REACTIONS)

const isStepping = (c: Critter) => c.isTrotting || c.x !== c.goal

const breathOf = (c: Critter) => (c.doing === 'idle' && c.isWatched ? 0.6 - 0.6 * Math.cos(c.now / 420) : 0)

function move(c: Critter, seconds: number): void {
  const gap = c.goal - c.x
  const heading = Math.sign(gap)

  if (isStepping(c)) c.stride += seconds * (c.isTrotting ? 5.4 : clamp(c.pace / 14, 1.5, 7))
  else c.stride = 0
  c.x += heading * Math.min(Math.abs(gap), c.pace * seconds)

  if (c.lift > 0) {
    c.lift += c.rise * seconds
    c.rise -= GRAVITY * seconds
    if (c.lift <= 0) {
      c.squash.speed += Math.min(170, -c.rise) * 1.15
      c.lift = 0
      c.rise = 0
    }
  }

  glideOn(c.hover, seconds)
  turnOn(c.turn, seconds)
  turnOn(c.roll, seconds)
  settle(c.sink, seconds, isDucking(c) ? Math.max(17, c.sink.to) : c.sink.to)
  for (const one of springsOf(c)) {
    if (one === c.squash) settle(one, seconds, one.to + breathOf(c))
    else if (one === c.lean) settle(one, seconds, one.to + heading * Math.min(4, c.pace / 24))
    else settle(one, seconds)
  }
}

function live(c: Critter, elapsed: number): void {
  if (c.isCovering) c.clearedAt = c.now + 1500
  if (!c.isOffstage) {
    // Called back, or his patch has shrunk: he hurries in.
    c.x += clamp(within(c, c.x) - c.x, -3, 3)
    c.goal = within(c, c.goal)
  }
  decide(c)
  perform(c)
  for (let left = elapsed; left > 0; left -= 8) move(c, Math.min(left, 8) / 1000)

  if (c.now > c.blinkAt && c.isWatched) {
    if (c.lids.to === 1) c.lids.at = 0
    c.blinkAt = c.now + (Math.random() < 0.2 ? 260 : between(2200, 5200))
  }
  c.bits = c.bits.filter(bit => c.now - bit.at < bit.ms)
}

// ---- Reduced motion: one still picture for each thing he would do.

const STILLS: Record<Mode | Reaction, Pose> = {
  idle: {},
  thinking: { lean: 6, look: [1, -1] },
  typing: { arms: [9, -2], look: [0, 1] },
  running: { arms: [2, 12], reach: [0, 6], lean: 4, squash: -3 },
  searching: { lean: 6, look: [1, 0] },
  asleep: { squash: 9, lids: 0 },
  hello: { arms: [0, ARMS_UP] },
  done: { arms: [ARMS_UP, ARMS_UP] },
  oops: { squash: 14, arms: [-3, -3], lids: 0 },
  sad: { squash: 7, arms: [-4, -4], look: [0, 1], lids: 0.5 },
  startled: { arms: [ARMS_UP, ARMS_UP], lids: 1.4 },
  petted: { squash: 5, lids: 0 },
  wake: {},
  held: { arms: 12, stilts: 4, lids: 1.3 },
  dropped: {},
  telling: { arms: [0, 12], look: [0, -1] },
}

function holdStill(c: Critter): void {
  const isOver = typeof c.wait !== 'number' || c.now >= c.wait

  c.act = undefined
  if (c.props.isBusy) c.stirredAt = c.now
  if (c.props.cue.seq !== c.seenCue) {
    c.seenCue = c.props.cue.seq
    if (c.props.settings.reacts) {
      c.doing = c.props.cue.kind
      c.wait = c.now + 2500
    }
  } else if (c.props.isHeld) {
    c.doing = 'held'
  } else if (isOver || c.doing === 'held') {
    c.doing = modeOf(c)
  }

  relax(c)
  Object.assign(c, { x: HOME, goal: HOME, lift: 0, rise: 0, stride: 0, bits: [] })
  for (const one of [c.hover, c.turn, c.roll]) Object.assign(one, { at: 0, end: 0 })
  Object.assign(c.sink, { at: 0, to: 0, speed: 0 })
  strike(c, STILLS[c.doing])
  snap(c)
}

// ---- Drawing him.

type Part = { x: number; y: number; w: number; h: number; color: string; isBody?: true }

/** His blocks as he holds them now, from back to front, standing on `ground`. */
function partsOf(c: Critter, ground: number): { parts: Part[]; hips: number; waist: number } {
  const steps = Math.sin(c.stride * FULL)
  const squash = clamp(c.squash.at, -8, 15)
  const facing = Math.cos(c.turn.at)
  const across = Math.max(0.16, Math.abs(facing))
  const legs = clamp(LEGS.height + c.stilts.at - squash * 0.32 + (c.lift > 0 ? 1 : 0), 0, 26)
  const tall = BODY.height - squash * 0.85
  const wide = Math.max(12, BODY.width + squash * 0.9 + c.girth.at) * across
  const hips = ground - legs - Math.abs(steps) * 1.4
  const top = hips - tall
  const left = c.x - wide / 2
  const scaleX = wide / BODY.width
  const scaleY = tall / BODY.height
  const parts: Part[] = []

  LEGS.at.forEach((at, i) => {
    const step = Math.max(0, i % 2 ? steps : -steps) * 4
    const up = Math.min(legs, Math.max(isStepping(c) ? step : 0, c.feet[i]!.at))
    parts.push({ x: left + at * scaleX, y: hips - 1, w: Math.max(2, LEGS.width * across), h: legs + 1 - up, color: CLAY })
  })
  if (!c.isHiding) {
    c.arms.forEach((arm, i) => {
      const y = clamp(top + ARMS.top * scaleY - arm.at - (isDucking(c) ? 5 : 0), top - 4, hips - ARMS.size)
      const size = Math.max(0, ARMS.size + c.reach[i]!.at) * across
      if (size > 0.5) parts.push({ x: i ? left + wide - 3 : left - size, y, w: size + 3, h: ARMS.size, color: CLAY })
    })
  }
  parts.push({ x: left, y: top, w: wide, h: tall, color: CLAY, isBody: true })

  if (facing > 0 && !c.isHiding) {
    const y = top + (EYES.top + EYES.height / 2) * scaleY + c.look[1].at * 2.5

    EYES.at.forEach((at, i) => {
      const lids = c.wink === i ? 0 : clamp(c.lids.at, 0, 1.4)
      const isShut = lids < 0.25
      const w = (isShut ? EYES.width + 2 : EYES.width) * across
      const h = isShut ? 2 : EYES.height * lids
      const inward = i ? -c.cross.at : c.cross.at
      const x = left + (at + EYES.width / 2 + inward) * scaleX + c.look[0].at * 3
      parts.push({ x: x - w / 2, y: y - h / 2, w, h, color: INK })
    })
  }

  // Nearer is bigger, measured from where he stands.
  const near = c.zoom.at
  const closer = (part: Part): Part => ({
    ...part,
    x: c.x + (part.x - c.x) * near,
    y: ground + (part.y - ground) * near,
    w: part.w * near,
    h: part.h * near,
  })

  return {
    parts: parts.map(closer),
    hips: ground + (hips - ground) * near,
    waist: ground - ((ground - top) / 2) * near,
  }
}

function draw(c: Critter): Pixels {
  const width = c.props.columns * ACROSS
  const px: Pixels = Array.from({ length: HEIGHT }, () => Array<string | undefined>(width).fill(undefined))
  const ground = HEIGHT - c.lift - c.hover.at + c.sink.at
  const { parts, hips, waist } = partsOf(c, ground)

  if (Math.abs(c.roll.at) < 0.01) drawUpright(px, parts, hips, c)
  else drawRolled(px, parts, ground, waist, c)
  for (const bit of c.bits) drawBit(px, bit, c.now)

  return px
}

function drawUpright(px: Pixels, parts: Part[], hips: number, c: Critter): void {
  /** How far he leans at a height: his feet stay put and his top goes furthest. */
  const slant = (y: number) => c.lean.at * clamp((hips - y) / BODY.height, 0, 1.3)

  for (const { x, y, w, h, color, isBody } of parts) {
    for (let row = Math.max(0, Math.round(y)); row < Math.min(HEIGHT, Math.round(y + h)); row++) {
      // Eyes and arms lean along but keep their shape; only the body slants.
      const start = Math.round(x + slant(isBody ? row : y + h / 2))
      const end = Math.min(px[row]!.length, start + Math.max(1, Math.round(w)))
      for (let at = Math.max(0, start); at < end; at++) px[row]![at] = color
    }
  }
}

/** Turned over: every pixel asks which of his blocks it lies in, once he is turned back. */
function drawRolled(px: Pixels, parts: Part[], ground: number, middle: number, c: Critter): void {
  const sin = Math.sin(c.roll.at)
  const cos = Math.cos(c.roll.at)
  const reach = 46 * c.zoom.at
  let lowest = -Infinity

  for (const { x, y, w, h } of parts) {
    for (const [cornerX, cornerY] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]] as const) {
      lowest = Math.max(lowest, middle + (cornerX - c.x) * sin + (cornerY - middle) * cos)
    }
  }
  // On the floor his lowest corner touches it; in the air he turns about his middle.
  const centre = middle + (c.lift > 0 || c.hover.at > 0 ? 0 : ground - lowest)

  for (let row = Math.max(0, Math.floor(centre - reach)); row < Math.min(HEIGHT, centre + reach); row++) {
    for (let at = Math.max(0, Math.floor(c.x - reach)); at < Math.min(px[row]!.length, c.x + reach); at++) {
      const dx = at + 0.5 - c.x
      const dy = row + 0.5 - centre
      const x = c.x + dx * cos + dy * sin
      const y = middle - dx * sin + dy * cos
      for (const part of parts) {
        if (x >= part.x && x < part.x + part.w && y >= part.y && y < part.y + part.h) px[row]![at] = part.color
      }
    }
  }
}

function drawBit(px: Pixels, bit: Bit, now: number): void {
  const part = (now - bit.at) / bit.ms
  const art = bit.art === 'heart' ? HEART : ZED
  const color = bit.art === 'heart' ? '#E5647A' : 'inactive'
  const size = part < 0.15 || part > 0.85 ? 1 : 2
  const x = Math.round(bit.x + Math.sin(part * 9) * 2 + (bit.art === 'zed' ? part * 9 : 0) - art[0]!.length * size * 0.5)
  const y = Math.round(bit.y - part * 26 - art.length * size * 0.5)

  art.forEach((row, j) =>
    [...row].forEach((mark, i) => {
      if (mark === '.') return
      for (let dy = 0; dy < size; dy++) {
        for (let dx = 0; dx < size; dx++) {
          const line = px[y + j * size + dy]
          const at = x + i * size + dx
          if (line && at >= 0 && at < line.length) line[at] = color
        }
      }
    }),
  )
}

/** Rows that look the same become one taller row, and each run of a color one Box. */
function toTree(px: Pixels, surface: ClientSurface<number>) {
  const { Box } = surface.elements
  const rows: { cells: (string | undefined)[]; count: number }[] = []

  for (const cells of px) {
    const above = rows.at(-1)
    if (above?.cells.every((color, x) => color === cells[x])) above.count += 1
    else rows.push({ cells, count: 1 })
  }

  return Box({
    flexDirection: 'column',
    width: px[0]!.length / ACROSS,
    height: ROWS,
    children: rows.map(({ cells, count }) => {
      const height = count / DOWN
      const runs: { color: string | undefined; length: number }[] = []

      for (const color of cells) {
        const before = runs.at(-1)
        if (before && before.color === color) before.length += 1
        else runs.push({ color, length: 1 })
      }
      if (runs.at(-1)?.color === undefined) runs.pop()

      return Box({
        flexDirection: 'row',
        flexShrink: 0,
        height,
        children: runs.map(({ color, length }) =>
          Box({ flexShrink: 0, width: length / ACROSS, height, ...(color && { backgroundColor: color }) }),
        ),
      })
    }),
  })
}

// ---- The world around him.

function coversText(c: Critter, surface: ClientSurface<number>): boolean {
  const from = (c.x - REACH) / ACROSS
  const to = (c.x + REACH) / ACROSS
  const top = (HEIGHT - BODY.height - LEGS.height) / DOWN

  return surface.beneath.some(
    shape => shape.kind === 'conversation' && shape.x < to && shape.x + shape.columns > from && shape.y + shape.rows > top,
  )
}

/** Something of the app's has come to lie over him, as the message box does when it grows. */
function isBuried(c: Critter, surface: ClientSurface<number>): boolean {
  if (c.props.isHeld || c.props.seat !== 'free' || c.props.place.from !== 'foot') return false

  const from = (c.x - REACH) / ACROSS
  const to = (c.x + REACH) / ACROSS

  return surface.beneath.some(
    shape => shape.kind === 'interface' && shape.x < to && shape.x + shape.columns > from && shape.y < ROWS - 0.4 && shape.y + shape.rows > ROWS - 2,
  )
}

/** In the hand: says where his patch belongs for him to stay under the pointer. */
function drag(c: Critter, across: number, down: number, surface: ClientSurface<number>): void {
  const { columns, place } = c.props
  const grab = c.grab!
  const right = place.right + columns - across + grab.across - HOME / ACROSS
  const up = place.up + ROWS - down - grab.up

  surface.post({ kind: 'move', from: place.from, right, up })
}

function letGo(c: Critter, surface: ClientSurface<number>): void {
  const wasMoving = c.grab?.isMoving === true

  c.grab = undefined
  if (wasMoving) surface.post({ kind: 'drop' })
  else if (c.props.settings.follows) react(c, 'petted')
}

function feel(c: Critter, event: ClientPointerEvent, surface: ClientSurface<number>): void {
  if (event.type === 'enter') return
  if (event.type === 'leave') {
    c.pointer = undefined

    return
  }

  const across = event.fine?.x ?? event.x + 0.5
  const down = event.fine?.y ?? event.y + 0.5
  const x = across * ACROSS
  const y = down * DOWN

  if (c.grab) {
    if (event.type === 'up' || event.button === undefined) return letGo(c, surface)
    // A hand is never quite still: it takes a real pull to pick him up.
    c.grab.isMoving ||= Math.hypot(x - c.grab.x, y - c.grab.y) > 8
    if (c.grab.isMoving) drag(c, across, down, surface)

    return
  }

  const feet = HEIGHT - c.lift - c.hover.at + c.sink.at
  const isOnHim = Math.abs(x - c.x) < REACH + 3 && y > feet - 38 && y < feet + 4

  if (isOnHim && event.type === 'down' && event.button === 'left') {
    c.grab = { across: (x - c.x) / ACROSS, up: ROWS - down, x, y, isMoving: false }
  }
  if (!c.props.settings.follows) return
  // He drops what he was playing at when the pointer comes by.
  if (!c.pointer && c.doing === 'idle') play(c, 'idle', LOOPS.idle(c))
  c.pointer = { x, y }
  if (isOnHim) c.stirredAt = c.now
}

function tick(c: Critter, surface: ClientSurface<number>): void {
  const clock = performance.now()
  // Late beats are made up for, but after a pause (a sleeping laptop) he does not race.
  const elapsed = clamp(clock - c.tickedAt, TICK_MS, 3 * TICK_MS)
  const isIdle = !c.props.isBusy && !(c.act && c.doing in REACTIONS)

  c.tickedAt = clock
  c.now += elapsed

  c.isWatched = surface.isWindowFocused
  if (c.isWatched) {
    // He is glad to see them back.
    const wasAway = c.leftAt !== undefined && clock - c.leftAt > AWAY_MS
    if (wasAway && isIdle && c.props.settings.reacts) react(c, 'hello')
    c.leftAt = undefined
  } else {
    c.leftAt ??= clock
  }

  if (surface.isMotionReduced || c.props.settings.energy === 'still') holdStill(c)
  else live(c, elapsed)
  if (!c.hasReported && c.now > 3_000) {
    c.hasReported = true
    surface.post({ kind: 'up' })
  }
  if (!isBuried(c, surface)) {
    c.hasAsked = false
  } else if (!c.hasAsked) {
    c.hasAsked = true
    surface.post({ kind: 'buried' })
  }

  c.px = draw(c)
  const picture = c.px.map(row => row.join()).join('|')
  if (picture === c.shown) return

  c.shown = picture
  c.frame += 1
  surface.setState(c.frame)
}

const critters = new WeakMap<object, Critter>()

const Clawd: ClientModule<ClawdProps, number> = (props, surface) => {
  const known = critters.get(surface)
  const c = known ?? hatch(props)

  c.props = props
  c.isCovering = coversText(c, surface)

  if (!known) {
    critters.set(surface, c)
    if (props.settings.reacts) react(c, 'hello')
    c.px = draw(c)
    surface.onPointer(event => feel(c, event, surface))
    surface.every(TICK_MS, () => tick(c, surface))
  }

  return toTree(c.px, surface)
}

export default Clawd
