/** Purifier control commands for Coway IoCare API. */

import {
  CommandCode,
  Endpoint,
  PREFILTER_CYCLE,
} from "../constants.js";
import { CowayError } from "../errors.js";
import type { JsonObject } from "../types.js";
import type { DeviceAttributes } from "./models.js";
import { CowayDataClient } from "./data.js";

export class CowayControlClient extends CowayDataClient {
  private getRequiredControlIdentifiers(
    deviceAttr: DeviceAttributes,
  ): { deviceId: string; placeId: string } {
    const { deviceId, placeId } = deviceAttr;

    if (!deviceId || !placeId) {
      throw new CowayError(
        "DeviceAttributes.deviceId and DeviceAttributes.placeId are required for control requests.",
      );
    }

    return { deviceId, placeId };
  }

  private validateControlResponse(
    response: JsonObject | string,
    commandName: string,
  ): void {
    if (typeof response === "object" && response !== null) {
      if ("error" in response) throw new CowayError("Coway rejected " + commandName);
      if (response.code != null && response.code !== "S1000") {
        throw new CowayError("Coway rejected " + commandName + " (code " + String(response.code) + ")");
      }
      const header = response.header ?? {};
      if ("error_code" in header) {
        throw new CowayError(
          `Failed to execute ${commandName} command. ` +
            `Error code: ${header.error_code}, ` +
            `Error message: ${header.error_text}`,
        );
      }
    } else {
      throw new CowayError(
        `Failed to execute ${commandName} command. Response: ${response}`,
      );
    }
  }

  async sendControl(
    deviceAttr: DeviceAttributes,
    command: string,
    value: string,
    commandName: string,
  ): Promise<void> {
    const { deviceId, placeId } = this.getRequiredControlIdentifiers(deviceAttr);

    await this._checkToken();

    const url =
      `${Endpoint.BASE_URI}${Endpoint.PLACES}/` +
      `${placeId}/devices/` +
      `${deviceId}/control-status`;
    const headers = this.constructControlHeader();
    const data = {
      attributes: { [command]: value },
      isMultiControl: false,
      refreshFlag: false,
    };

    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(this.timeout),
    });

    this.validateControlResponse(await this.controlCommandResponse(resp), commandName);
  }

  /** Change pre-filter wash frequency. Value can be 2, 3, or 4. */
  async changePrefilterSetting(
    deviceAttr: DeviceAttributes,
    value: 2 | 3 | 4,
  ): Promise<void> {
    const { deviceId, placeId } = this.getRequiredControlIdentifiers(deviceAttr);

    await this._checkToken();

    const url =
      `${Endpoint.BASE_URI}${Endpoint.PLACES}/` +
      `${placeId}/devices/` +
      `${deviceId}/control-param`;
    const headers = this.constructControlHeader();

    const cycle = PREFILTER_CYCLE[value];
    const data = {
      attributes: { [CommandCode.PREFILTER]: cycle },
      deviceSerial: deviceId,
      placeId,
      refreshFlag: false,
    };

    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(this.timeout),
    });

    const response = await this.controlCommandResponse(resp);
    this.validateControlResponse(response, "prefilter");
    this.filterCache.delete(deviceId);
  }
}
