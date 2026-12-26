export interface Landmark { x: number; y: number; z: number; visibility?: number }
/** The parts of MediaPipe's PoseLandmarkerResult that are used. */
export interface PoseResult { landmarks: Landmark[][]; worldLandmarks: Landmark[][] }
export interface Options { fps: number; /** metres */ personHeight: number; /** pixels */ videoWidth: number; /** pixels */ videoHeight: number }
/** One value per frame; null where it can't be measured from this camera side. */
export type Series = (number | null)[];
export interface Sided { left: Series; right: Series }
export interface Measurements {
  kneeBend: Sided; hipBend: Sided; ankleBend: Sided; kneeInOut: Sided; armRaise: Sided; elbowBend: Sided; footSpeed: Sided;
  trunkLeanForward: Series; trunkLeanSideways: Series; balancePointHeight: Series; bodySpeed: Series;
}
export interface Analysis {
  fps: number; times: number[]; measurements: Measurements;
  joints: Record<string, [number, number, number]>[];
  onGround: { left: boolean[]; right: boolean[] };
  camera: 'side' | 'angled' | 'front-or-back';
  warnings: string[];
}
export function analysePose(results: (PoseResult | null | undefined)[], options: Options): Analysis;
export const MEASUREMENTS: Record<keyof Measurements, { label: string; unit: string; sided: boolean; about: string }>;
