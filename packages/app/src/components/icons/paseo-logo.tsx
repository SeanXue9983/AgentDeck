import { Image } from "react-native";

// AgentDeck logo assets, generated from branding/agentdeck-logo-source.png by
// branding/make-assets.py (cropped emblem + horizontal mark+wordmark lockup).
const MARK_SOURCE = require("../../../assets/images/agentdeck-mark.png");
const LOCKUP_SOURCE = require("../../../assets/images/agentdeck-lockup-horizontal.png");

// The canonical 580×144 lockup aspect. The raster lockup is composed onto the same
// aspect so layout math derived from it (phone sidebar ink offsets) keeps working.
export const PASEO_LOCKUP_WIDTH = 580;
export const PASEO_LOCKUP_HEIGHT = 144;
export const PASEO_LOCKUP_STROKE_WIDTH = 12.49;

export interface PaseoLogoProps {
  size?: number;
  /** Unused: the AgentDeck mark is a multicolor image, so there is nothing to tint. */
  color?: string;
}

export interface PaseoLockupProps {
  height?: number;
  /** Unused: the AgentDeck lockup is a multicolor image, so there is nothing to tint. */
  color?: string;
}

export function PaseoLogo({ size = 64 }: PaseoLogoProps) {
  return (
    <Image
      source={MARK_SOURCE}
      style={{ width: size, height: size }}
      resizeMode="contain"
    />
  );
}

export function PaseoLockup({ height = 22 }: PaseoLockupProps) {
  const width = (PASEO_LOCKUP_WIDTH * height) / PASEO_LOCKUP_HEIGHT;
  return (
    <Image
      source={LOCKUP_SOURCE}
      style={{ width, height }}
      resizeMode="contain"
    />
  );
}
