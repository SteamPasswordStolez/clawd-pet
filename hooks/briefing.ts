// Turns what the session already knows into something Clawd can say in a breath. No model
// is asked for any of it, so a briefing costs nothing.

export type Step = { content: string; status: string }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const stepsFrom = (list: unknown): Step[] =>
  Array.isArray(list)
    ? list.filter(isRecord).map(one => ({ content: String(one.content ?? ''), status: String(one.status ?? 'pending') }))
    : []

/** The plan as this call leaves it, or undefined when the call is about something else. */
export function planAfter(plan: readonly Step[], tool: string, input: Record<string, unknown>): readonly Step[] | undefined {
  if (tool === 'TodoWrite') return stepsFrom(input.todos)
  if (!tool.endsWith('__update_plan')) return undefined
  if (Array.isArray(input.items)) return stepsFrom(input.items)

  const done = new Set(Array.isArray(input.done) ? input.done.map(Number) : [])
  let start = typeof input.start === 'number' ? input.start - 1 : -1
  if (input.advance === true) {
    const at = plan.findIndex(step => step.status === 'in_progress')
    done.add(at + 1)
    start = plan.findIndex((step, i) => i > at && step.status === 'pending')
  }

  return plan.map((step, i) => ({
    ...step,
    status: i === start ? 'in_progress' : done.has(i + 1) ? 'completed' : step.status,
  }))
}

/** `2/4 시험 돌리기`, or undefined while no step is under way. */
export function stepWords(plan: readonly Step[]): string | undefined {
  const at = plan.findIndex(step => step.status === 'in_progress')

  return at < 0 ? undefined : `${at + 1}/${plan.length} ${plan[at]!.content}`
}

export function shorten(text: string, most: number): string {
  const letters = [...text]
  if (letters.length <= most) return text

  const cut = letters.slice(0, most - 1).join('')
  const space = cut.lastIndexOf(' ')

  return `${space > most / 2 ? cut.slice(0, space) : cut}…`
}

/** Its lines without headings, code, links and the rest of the markup. */
function linesOf(answer: string): string[] {
  const lines = answer
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]|~~/g, '')
    .split('\n')
  const body = lines.filter(line => !/^\s*#/.test(line))

  return (body.some(line => line.trim() !== '') ? body : lines)
    .map(line => line.replace(/^\s*(?:#+|[-•>]|\d+\.)\s+/, '').trim())
    .filter(line => line.length > 1 && !/^[|\-=\s]+$/.test(line))
}

/** The first thing an answer says. */
export function gistOf(answer: string, most = 64): string {
  const first = linesOf(answer)[0] ?? ''

  return shorten(/^.*?[.!?。](?=\s|$)/.exec(first)?.[0] ?? first, most)
}

/** What an answer ends by asking, if it does. */
export function questionOf(answer: string, most = 64): string | undefined {
  const last = linesOf(answer).at(-1) ?? ''
  if (!/[?？]$/.test(last)) return undefined

  return shorten(/[^.!?。]*[?？]$/.exec(last)?.[0].trim() ?? last, most)
}

export function spanOf(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (days > 0) return hours % 24 ? `${days}일 ${hours % 24}시간` : `${days}일`
  if (hours > 0) return minutes % 60 ? `${hours}시간 ${minutes % 60}분` : `${hours}시간`

  return minutes > 0 ? `${minutes}분` : `${Math.max(1, Math.round(ms / 1000))}초`
}

/** How many cells a line of it takes: a Hangul syllable is two wide. */
export const cellsOf = (text: string): number =>
  [...text].reduce((cells, letter) => cells + (letter.codePointAt(0)! >= 0x1100 ? 2 : 1), 0)
