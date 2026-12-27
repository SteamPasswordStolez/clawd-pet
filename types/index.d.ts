/** What Claude is doing while a turn runs: `typing` changes a file, `running` is any other tool at work. */
export type Activity = 'thinking' | 'typing' | 'running' | 'searching'

/** Something that just happened, for Clawd to react to once; `seq` tells two apart. */
export type Cue = { kind: 'done' | 'oops' | 'sad' | 'startled'; seq: number }

export type Scene = { activity: Activity; cue: Cue }

/** How restless he may be, from a statue to never sitting still. */
export type Energy = 'still' | 'calm' | 'normal' | 'lively' | 'wild'

/** What he may move for. */
export type Occasions = {
  /** Playing, and dozing off, while nothing is going on. */
  plays: boolean
  /** Acting out the work while Claude is at it; otherwise he holds a pose for it. */
  works: boolean
  /** Cheering when a turn is done, wincing when something fails, saying hello. */
  reacts: boolean
  /** Running to the pointer, and being petted. */
  follows: boolean
  /** Acts that take him away from his spot. */
  roams: boolean
}

/** How much he tells: nothing, only what matters, or every step. */
export type Briefs = 'off' | 'important' | 'detailed'

/** What the person has chosen for him, kept between sessions. */
export type Settings = Occasions & { energy: Energy; briefs: Briefs }

/** A place for his patch, in cells: `right` is how far its right end lies left of the message box's. */
export type Spot = {
  /** What `up` counts from: the top edge of the message box, or the foot of the row under it. */
  from: 'edge' | 'foot'
  right: number
  up: number
}

/** The last thing he had to say, `text` empty once it has been read; `until` is when it stops being news. */
export type Saying = { text: string; seq: number; until: number }

/** `tail` is where it points down at him, in cells from its left end. */
export type BubbleProps = { text: string; seq: number; width: number; tail: number }

/** What the hooks module hands the drawing. */
export type ClawdProps = Scene & {
  isBusy: boolean
  /** `floor`: beside the message box. `ledge`: on its top edge. `free`: wherever he was put. */
  seat: 'floor' | 'ledge' | 'free'
  /** Where his patch is drawn now. */
  place: Spot
  isHeld: boolean
  /** The number of what he is saying, 0 for nothing. */
  saying: number
  /** How wide a patch he has to run about on, in cells. */
  columns: number
  settings: Settings
}

declare module 'claude-code' {
  interface PluginState {
    'clawd-pet': { scene: Scene; isHidden: boolean; settings: Settings; isUnwell: boolean; spot: Spot | null; isHeld: boolean; saying: Saying }
  }
}
