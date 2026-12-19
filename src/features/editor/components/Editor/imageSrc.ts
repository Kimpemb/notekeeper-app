// src/features/editor/components/Editor/imageSrc.ts
//
// Pure helper (no Tauri import) so it can be unit-tested.

/** True for sources the webview can load directly. Local file paths still need convertFileSrc. */
export function isDirectImageSrc(src: string): boolean {
  return /^(https?:|data:|blob:)/i.test(src.trim());
}
