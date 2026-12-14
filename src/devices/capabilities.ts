import { LightMode, type LightModeValue } from "../constants.js";
import type { DeviceAttributes } from "./models.js";

export type PurifierMode = "auto" | "night" | "eco" | "rapid";
export type FanSpeed = 1 | 2 | 3;

export interface DeviceCapabilities {
  readonly modes: readonly PurifierMode[];
  readonly lightModes: readonly LightModeValue[];
  readonly fanSpeeds: readonly FanSpeed[];
}

export function capabilitiesFor(attr: DeviceAttributes): DeviceCapabilities {
  const values = [attr.model, attr.modelCode, attr.productName, attr.code];
  const modes: PurifierMode[] = ["auto", "night"];
  const lightModes: LightModeValue[] = [LightMode.ON, LightMode.OFF];
  for (const value of values) {
    if (!value) continue;
    const label = value.toLowerCase();
    if (label.includes("1512")) {
      modes[1] = "eco";
      break;
    }
    if (label.includes("250") || label.includes("ap-1720g")) {
      modes.push("rapid");
      lightModes.push(LightMode.AQI_OFF);
      break;
    }
    if (label.includes("icon")) {
      lightModes.push(LightMode.AQI_OFF, LightMode.HALF_OFF);
      break;
    }
  }
  return { modes, lightModes, fanSpeeds: [1, 2, 3] };
}
