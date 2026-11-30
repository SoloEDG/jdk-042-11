export const COLS = 32;
export const ROWS = 12;
export const CELL_COUNT = COLS * ROWS;
export type Order = 'rows' | 'columns' | 'radial' | 'scatter';
export interface Scene { id: string; name: string; cells: number[]; hold: number }
export interface FlipRules { order: Order; capacity: number; duration: number; stagger: number }
export interface SoundSettings { enabled: boolean; volume: number; tone: number; spread: number }

export type CameraDirection = 'rows' | 'rows-reverse' | 'columns' | 'columns-reverse';
export interface CameraProfile {
  id: string;
  label: string;
  /* frames per second */
  fps: number;
  /* single-line exposure, milliseconds */
  exposure: number;
  /* whole-frame readout, milliseconds */
  readout: number;
  direction: CameraDirection;
}
export interface MusicAnchor {
  id: string;
  label: string;
  sceneId: string;
  /* absolute music time, seconds — the only accepted unit */
  time: number;
  locked: boolean;
}
export interface SafetySettings {
  /* master switch for the photography safety desk */
  enabled: boolean;
  profiles: CameraProfile[];
  primaryId: string;
  anchors: MusicAnchor[];
  /* how far a scene may slide later than its baseline, seconds */
  leadRange: number;
  /* how many safe photographs each camera needs */
  minSafeFrames: number;
}
export interface SafetyLogProfile {
  id: string;
  label: string;
  frames: number;
  safe: number;
  required: number;
  passed: boolean;
  anchors: Array<{ anchorId: string; frame: number | null; ok: boolean }>;
}
export interface SafetyLog {
  at: number;
  signature: string;
  status: 'pass' | 'fail' | 'incomplete';
  revision: number;
  duration: number;
  note: string;
  /* realised scene starts of the approved schedule, seconds */
  starts: number[];
  /* realised hold length of each scene, seconds — a longer hold buys extra clean frames */
  holds: number[];
  /* anchors accepted at approval time, so a reopened show can be re-verified against them */
  anchors: MusicAnchor[];
  profiles: SafetyLogProfile[];
  failures: Array<{ profileId: string; sceneId: string; code: string; detail: string }>;
}
export interface ShowDocument {
  version: 2;
  title: string;
  scenes: Scene[];
  rules: FlipRules;
  sound: SoundSettings;
  safety: SafetySettings;
  safetyLog?: SafetyLog;
}
export interface FlipEvent { cell: number; from: number; to: number; start: number; end: number; sceneId: string }
export interface CueSpan { sceneId: string; start: number; settled: number; end: number; flips: number }
export interface PerformancePlan { events: FlipEvent[]; cues: CueSpan[]; duration: number; peak: number }
export interface DiscState { face: number; angle: number; moving: boolean }

export interface FrameState {
  index: number;
  /* first scanline exposure window opens */
  start: number;
  /* last scanline exposure window closes */
  end: number;
  center: number;
  faces: Uint8Array;
  phases: Float32Array;
  luma: Float32Array;
  /* discs caught with the hinge between the two faces */
  broken: number[];
  /* settled pattern this photograph reads end-to-end, if any */
  matched: string | null;
  safe: boolean;
  closedEye: boolean;
  torn: boolean;
  anchorIds: string[];
}
export interface AnchorResult {
  anchorId: string;
  label: string;
  locked: boolean;
  time: number;
  sceneId: string;
  frame: number | null;
  ok: boolean;
  reason: string;
}
export interface SceneReadResult {
  sceneId: string;
  from: number;
  to: number;
  frames: number[];
  safeFrames: number[];
  cleanAgainst: string[];
  dirtyAgainst: string[];
  ok: boolean;
}
export interface ProfileReport {
  profile: CameraProfile;
  frames: FrameState[];
  safeFrames: number[];
  brokenFrames: number[];
  closedFrames: number[];
  anchors: AnchorResult[];
  scenes: SceneReadResult[];
  passed: boolean;
  required: number;
}
export interface SafetyFailure {
  profileId: string;
  sceneId: string;
  anchorId?: string;
  code: 'anchor' | 'scene' | 'incomplete' | 'invalid';
  detail: string;
  blockedAt: number | null;
}
export interface SafetyEvaluation {
  reports: ProfileReport[];
  failures: SafetyFailure[];
  status: 'pass' | 'fail' | 'incomplete';
  signature: string;
  duration: number;
}
export interface UniformAttempt {
  shift: number;
  failures: string[];
  pass: boolean;
}
export interface ConflictWindow {
  profileId: string;
  profileLabel: string;
  frame: number;
  start: number;
  end: number;
  broken: number;
  matched: string | null;
  reason: string;
  witness: FlipEvent | null;
}
export interface SafetyConflict {
  sceneId: string;
  anchorId: string | null;
  title: string;
  detail: string;
  windows: ConflictWindow[];
  uniform: UniformAttempt[];
  uniformOk: boolean;
  nonUniformNeeded: boolean;
}
export interface SolveResult {
  plan: PerformancePlan;
  starts: number[];
  /* hold length per scene, measured from its realised start */
  holds: number[];
  evaluation: SafetyEvaluation;
  baseline: SafetyEvaluation;
  status: 'pass' | 'fail' | 'incomplete';
  note: string;
  revision: number;
  elapsedMs: number;
  completed: boolean;
  uniformOk: boolean;
  conflicts: SafetyConflict[];
}
