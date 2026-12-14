import type { LayerRole } from "@tickerscape/contracts";

export interface LayerPromptSlot {
  role: LayerRole;
  suffix?: string;
  description?: string;
}

export interface LayerSplitPromptOptions {
  width: number;
  height: number;
  slots: LayerPromptSlot[];
  styleNote?: string;
}

const ROLE_PREFIX: Record<LayerRole, string> = {
  background: "00-background",
  far: "10-far",
  mid: "20-mid",
  subject: "30-subject",
  near: "40-near",
  fx: "50-fx",
};

const ROLE_DEFAULT_DESC: Record<LayerRole, string> = {
  background: "background (sky / distant backdrop, fully opaque)",
  far: "far (distant mountains or skyline)",
  mid: "mid (midground scenery)",
  subject: "subject (main character, animal, or focal object)",
  near: "near (foreground leaves, branches, or frame)",
  fx: "fx (atmosphere overlay such as glow, mist, or rain)",
};

export const BASE_SPLIT_TEMPLATE = `Split the attached image into {N} separate layers for a parallax live wallpaper.
Output each layer as its own PNG at exactly {W}x{H} pixels, all aligned to the same canvas.
Layers, from back to front: {ROLE_LIST}.
- Layer 1 (background) must be fully opaque and fill the whole canvas.
- All other layers must have a transparent background with soft, natural edges.
- Repaint any area hidden behind a front layer so that nothing is missing when layers move.
- Keep the original style, lighting and composition. Do not add text, numbers, logos or watermarks.
- Keep important content inside the central 90% of the canvas.
Name the files {FILE_NAMES}.`;

export const VARIANT_TEMPLATE = `Using the attached layer, create two variants with identical size, framing and alignment:
"{ID}.up.png": the same scene in a brighter, warmer, optimistic mood.
"{ID}.down.png": the same scene in a darker, cooler, overcast mood.
Change only lighting, color and weather. Do not move, add or remove any object.`;

/**
 * Builds canonical filenames for a list of layer slots, auto-appending -a/-b
 * when multiple slots share the same role.
 */
export function buildLayerFileNames(slots: readonly LayerPromptSlot[]): string[] {
  const counts = new Map<LayerRole, number>();
  for (const slot of slots) {
    counts.set(slot.role, (counts.get(slot.role) ?? 0) + 1);
  }
  const seen = new Map<LayerRole, number>();
  return slots.map((slot) => {
    const prefix = ROLE_PREFIX[slot.role];
    const total = counts.get(slot.role) ?? 1;
    const index = seen.get(slot.role) ?? 0;
    seen.set(slot.role, index + 1);

    if (slot.suffix) {
      return `${prefix}-${slot.suffix.replace(/[^a-zA-Z0-9]/g, "")}.png`;
    }
    if (total > 1) {
      const letter = String.fromCharCode(97 + index);
      return `${prefix}-${letter}.png`;
    }
    return `${prefix}.png`;
  });
}

/**
 * Generates an English prompt for splitting an image into aligned transparent PNG layers
 * per docs/contracts/layer-pack.md §5.
 */
export function generateLayerSplitPrompt(options: LayerSplitPromptOptions): string {
  const fileNames = buildLayerFileNames(options.slots);
  const roleList = options.slots
    .map((slot, i) => `${i + 1}) ${slot.description?.trim() || ROLE_DEFAULT_DESC[slot.role]}`)
    .join("; ");

  let prompt = BASE_SPLIT_TEMPLATE.replace("{N}", String(options.slots.length))
    .replace("{W}", String(Math.round(options.width)))
    .replace("{H}", String(Math.round(options.height)))
    .replace("{ROLE_LIST}", roleList)
    .replace("{FILE_NAMES}", fileNames.join(", "));

  if (options.styleNote && options.styleNote.trim().length > 0) {
    prompt += `\nStyle note: ${options.styleNote.trim()}`;
  }
  return prompt;
}

/**
 * Generates an English prompt for creating `.up.png` and `.down.png` mood variants
 * per docs/contracts/layer-pack.md §5.
 */
export function generateVariantPrompt(layerId: string): string {
  const cleanId = layerId.replace(/\.png$/i, "");
  return VARIANT_TEMPLATE.replaceAll("{ID}", cleanId);
}
