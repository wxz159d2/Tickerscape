/**
 * Layer pack types synchronized with docs/contracts/layer-pack.md and crates/layerpack.
 */
export const LAYER_ROLES = ["background", "far", "mid", "subject", "near", "fx"] as const;
export type LayerRole = (typeof LAYER_ROLES)[number];

export const MOTION_TYPES = ["sway", "breathe", "float", "drift", "flicker", "mesh-wave"] as const;
export type MotionType = (typeof MOTION_TYPES)[number];

export const LAYER_PARAMS = ["energy", "mood", "wind", "light", "weather", "calm"] as const;
export type LayerParam = (typeof LAYER_PARAMS)[number];

export const BLEND_MODES = ["normal", "screen", "multiply", "add"] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export interface LayerPack {
  version: 0;
  canvas: { width: number; height: number };
  source?: { tool: string; note?: string };
  layers: Layer[];
}

export interface LayerVariants {
  up?: string;
  down?: string;
}

export interface Layer {
  id: string;
  file: string;
  role: LayerRole;
  depth: number;
  pivot: [number, number];
  variants?: LayerVariants;
  weight?: string;
  blend?: BlendMode;
  motions: Motion[];
}

export interface Motion {
  type: MotionType;
  amplitude: number;
  period_s: number;
  drive?: LayerParam;
}

export const PROBLEM_CODES = [
  "unrecognized_name",
  "not_png",
  "file_too_large",
  "pack_too_large",
  "too_few_layers",
  "too_many_layers",
  "no_background",
  "multiple_backgrounds",
  "too_small",
  "size_mismatch",
  "background_not_opaque",
  "layer_not_transparent",
  "orphan_file",
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

export type LayerPackProblem =
  | { code: "unrecognized_name"; file: string }
  | { code: "not_png"; file: string; reason: string }
  | { code: "file_too_large"; file: string; bytes: number }
  | { code: "pack_too_large"; bytes: number }
  | { code: "too_few_layers"; count: number }
  | { code: "too_many_layers"; count: number }
  | { code: "no_background" }
  | { code: "multiple_backgrounds" }
  | { code: "too_small"; width: number; height: number }
  | { code: "size_mismatch"; file: string; width: number; height: number }
  | { code: "background_not_opaque"; file: string; ratio: number }
  | { code: "layer_not_transparent"; file: string; ratio: number }
  | { code: "orphan_file"; file: string };

export interface ImportReport {
  pack: LayerPack;
  problems: LayerPackProblem[];
}
