// What Clawd has to say, written out as he says it. It stays for as long as it takes to
// read, waits while nobody is looking, and goes at a click.
import type { ClientModule, ClientSurface } from 'claude-code'

import type { BubbleProps } from '../types'

const PAPER = '#FAF9F5'
const INK = '#2B1714'
const CLAY = '#D77757'

const TICK_MS = 50
const LETTERS_A_TICK = 2
const readingMs = (letters: number) => Math.min(16_000, 4_000 + letters * 120)

type Talk = { props: BubbleProps; seq: number; letters: string[]; shown: number; leftMs: number; isHeld: boolean }

const begin = (props: BubbleProps): Talk => {
  const letters = [...props.text]

  return { props, seq: props.seq, letters, shown: 0, leftMs: readingMs(letters.length), isHeld: false }
}

const talks = new WeakMap<object, Talk>()

function tick(talk: Talk, surface: ClientSurface<number>): void {
  if (talk.shown < talk.letters.length) {
    talk.shown = surface.isMotionReduced ? talk.letters.length : talk.shown + LETTERS_A_TICK
    surface.setState(talk.shown)

    return
  }
  if (!surface.isWindowFocused || talk.isHeld || talk.leftMs <= 0) return

  talk.leftMs -= TICK_MS
  if (talk.leftMs <= 0) surface.post({ kind: 'read', seq: talk.seq })
}

const Bubble: ClientModule<BubbleProps, number> = (props, surface) => {
  const { Box, Text } = surface.elements
  const step = (width: number) => Box({ marginLeft: props.tail - width / 2, width, height: 0.3, backgroundColor: CLAY })
  const known = talks.get(surface)
  const talk = known ?? begin(props)

  if (known && known.seq !== props.seq) Object.assign(known, begin(props))
  if (!known) {
    talks.set(surface, talk)
    surface.every(TICK_MS, () => tick(talk, surface))
    surface.onPointer(event => {
      if (event.type === 'enter' || event.type === 'move') talk.isHeld = true
      if (event.type === 'leave') talk.isHeld = false
      if (event.type === 'down') surface.post({ kind: 'read', seq: talk.seq })
    })
  }

  return Box({
    flexDirection: 'column',
    width: props.width,
    children: [
      Box({
        borderStyle: 'round',
        borderColor: CLAY,
        backgroundColor: PAPER,
        paddingX: 1,
        width: props.width,
        children: Text({ color: INK, children: talk.letters.slice(0, talk.shown).join('') || ' ' }),
      }),
      step(2),
      step(1),
    ],
  })
}

export default Bubble
