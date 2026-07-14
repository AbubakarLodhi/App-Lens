import type { ColorSchemeEntry } from "../types";
import { captureUiRemote } from "./uiCapture";

export async function captureColorsRemote(
  url: string,
  waitMs = 4000,
): Promise<ColorSchemeEntry[]> {
  const { colors } = await captureUiRemote(url, waitMs);
  return colors;
}
