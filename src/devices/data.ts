/** Data-fetching layer for Coway IoCare purifiers. */

import {
  CATEGORY_NAME,
  Endpoint,
  Header,
  IocareApi,
  SensorCode,
  TrCode,
} from "../constants.js";
import {
  AuthError,
  CowayError,
  NoPurifiers,
  PasswordExpired,
  RateLimited,
  ServerMaintenance,
} from "../errors.js";
import {
  CowayMaintenanceClient,
} from "../account/maintenance.js";
import type {
  CowayPurifier,
  FilterSupply,
  PurifierData,
  PurifierDeviceSummary,
  PurifierTimerInfo,
  UserDeviceInfo,
} from "./models.js";
import {
  buildFilterDict,
  buildParsedInfoFromJson,
  buildPurifier,
  extractHtmlSupplements,
  parsePurifierHtml,
} from "./parser.js";
import type { JsonObject } from "../types.js";

function isLocalFailure(error: unknown): boolean {
  if (error instanceof AuthError || error instanceof RateLimited ||
      error instanceof PasswordExpired || error instanceof ServerMaintenance) return false;
  return error instanceof CowayError ||
    (error instanceof DOMException && error.name === "TimeoutError") ||
    (error instanceof TypeError && error.message === "fetch failed");
}

async function optional<T>(request: Promise<T>, fallback: T): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (!isLocalFailure(error)) throw error;
    return fallback;
  }
}

export class CowayDataClient extends CowayMaintenanceClient {
  protected readonly filterCache = new Map<string, { time: number; rows: FilterSupply[] }>();

  private async filtersFor(dev: PurifierDeviceSummary): Promise<FilterSupply[]> {
    const cached = this.filterCache.get(dev.deviceSerial);
    if (cached && performance.now() - cached.time < 600_000) return cached.rows;
    const rows = await this.asyncFetchFilterStatus(dev.placeId, dev.deviceSerial, dev.dvcNick);
    if (rows.length) this.filterCache.set(dev.deviceSerial, { time: performance.now(), rows });
    return rows;
  }

  /** Get all purifiers linked to Coway account. */
  async asyncGetPurifiers(): Promise<PurifierDeviceSummary[]> {
    if (!this.places) {
      await this.login();
    }

    const params: Record<string, string> = {
      pageIndex: "0",
      pageSize: "100",
    };
    let headers = await this.createEndpointHeader();

    const activePlaces = (this.places ?? []).filter(
      (place) => place.deviceCnt !== 0,
    );

    const fetchPlace = async (
      place: { placeId: string; deviceCnt: number },
    ): Promise<PurifierDeviceSummary[]> => {
      const url = `${Endpoint.BASE_URI}${Endpoint.PLACES}/${place.placeId}/devices`;
      const response = await this.getEndpoint(url, headers, params);

      if ("error" in response) {
        throw new CowayError(
          `Failed to get devices for Place ID: ${place.placeId}. Response: ${JSON.stringify(response.error)}`,
        );
      }

      const devices = response.data?.content as PurifierDeviceSummary[] | undefined;
      if (!devices) return [];
      // API may return placeId/deviceSerial as numbers — coerce to strings
      return devices
        .filter((device) => device.categoryName === CATEGORY_NAME)
        .map((device) => ({
          ...device,
          placeId: String(device.placeId),
          deviceSerial: String(device.deviceSerial),
          modelCode: String(device.modelCode),
          productModel: String(device.productModel),
        }));
    };

    try {
      const results = await Promise.all(activePlaces.map(fetchPlace));
      return results.flat();
    } catch (err) {
      if (err instanceof AuthError) {
        await this.login();
        headers = await this.createEndpointHeader();
        const results = await Promise.all(activePlaces.map(fetchPlace));
        return results.flat();
      }
      throw err;
    }
  }

  /** Keep account errors global and isolate failures of individual devices. */
  async asyncGetPurifiersData(): Promise<PurifierData> {
    const devices = await this.asyncGetPurifiers();
    if (!devices.length) throw new NoPurifiers("No purifiers found for this account");

    await optional(this.asyncServerMaintenanceNotice(), undefined);
    const metadata = await optional(this.asyncFetchUserDeviceMap(), new Map<string, UserDeviceInfo>());
    const purifiers: Record<string, CowayPurifier> = {};
    const failedDeviceIds: string[] = [];
    let firstFailure: unknown;

    // Limit pressure on the cloud for accounts with many devices.
    for (let i = 0; i < devices.length; i += 2) {
      const batch = devices.slice(i, i + 2);
      const results = await Promise.allSettled(batch.map(dev =>
        this.readDevice(dev, metadata.get(dev.deviceSerial) ?? null),
      ));
      for (const [index, result] of results.entries()) {
        const serial = batch[index].deviceSerial;
        if (result.status === "rejected") {
          if (!isLocalFailure(result.reason)) throw result.reason;
          firstFailure ??= result.reason;
          failedDeviceIds.push(serial);
        } else {
          purifiers[serial] = result.value;
        }
      }
    }
    if (failedDeviceIds.length === devices.length) throw firstFailure;
    return { purifiers, failedDeviceIds };
  }

  private async readDevice(dev: PurifierDeviceSummary, metadata: UserDeviceInfo | null): Promise<CowayPurifier> {
    const serial = dev.deviceSerial;
    const parts = await Promise.allSettled([
      this.asyncFetchControlStatus(serial, metadata),
      optional(this.asyncFetchAirHome(serial, metadata), {}),
      optional(this.filtersFor(dev), []),
      optional(this.asyncFetchTimer(serial, dev.dvcNick), {}),
    ] as const);
    for (const part of parts) {
      if (part.status === "rejected" && !isLocalFailure(part.reason)) throw part.reason;
    }
    const [control, air, filters, timer] = parts;
    if (control.status === "rejected") throw control.reason;
    if (air.status === "rejected") throw air.reason;
    if (filters.status === "rejected") throw filters.reason;
    if (timer.status === "rejected") throw timer.reason;
    const info = buildParsedInfoFromJson(control.value, air.value, metadata);
    for (const [key, supply] of Object.entries(buildFilterDict(filters.value))) {
      const fallback = info.filterInfo[key]?.filterRemain;
      info.filterInfo[key] = { ...supply, filterRemain: supply.filterRemain ?? fallback };
    }
    const offTimer = timer.value.offTimer ?? info.statusInfo["0008"];
    info.timerInfo = offTimer == null ? null : String(offTimer);

    if (!this.tokenProvider) {
      try {
        const html = await this.getPurifierHtml(dev.dvcNick, serial, dev.modelCode || dev.productModel, dev.placeId);
        const page = parsePurifierHtml(html);
        if (page) {
          const extra = extractHtmlSupplements(page);
          if (extra.mcuVersion) info.mcuInfo = { currentMcuVer: extra.mcuVersion };
          if (extra.lux != null) info.sensorInfo[SensorCode.LUX] = extra.lux;
        }
      } catch (error) {
        if (!isLocalFailure(error)) throw error;
      }
    }
    return buildPurifier(dev, info, filters.value);
  }

  /** Fetch user devices from iocareapi and return a map keyed by serial. */
  async asyncFetchUserDeviceMap(): Promise<Map<string, UserDeviceInfo>> {
    if (this.checkToken) {
      await this._checkToken();
    }

    const params = { pageIndex: "0", pageSize: "100" };
    const response = await this.getIocareApiEndpoint(
      IocareApi.USER_DEVICES,
      TrCode.USER_DEVICES,
      params,
    );

    const map = new Map<string, UserDeviceInfo>();

    if ("error" in response) return map;

    const devices = response.data?.deviceInfos as JsonObject[] | undefined;
    if (!Array.isArray(devices)) return map;

    for (const d of devices) {
      const serial = String(d.barcode ?? d.dvcSerial ?? "");
      if (!serial) continue;
      const info: UserDeviceInfo = {
        barcode: serial,
        dvcBrandCd: String(d.dvcBrandCd ?? ""),
        dvcTypeCd: String(d.dvcTypeCd ?? ""),
        prodName: String(d.prodName ?? ""),
        ordNo: String(d.ordNo ?? ""),
        admdongCd: String(d.admdongCd ?? ""),
        stationCd: String(d.stationCd ?? ""),
        resetDttm: String(d.resetDttm ?? ""),
        membershipYn: String(d.membershipYn ?? ""),
        selfManageYn: String(d.selfManageYn ?? ""),
        sellTypeCd: String(d.sellTypeCd ?? ""),
      };
      if (d.dvcNick != null) info.dvcNick = String(d.dvcNick);
      if (d.dvcSerial != null) info.dvcSerial = String(d.dvcSerial);
      map.set(serial, info);
    }

    return map;
  }

  /** Fetch control status from iocareapi (replaces HTML status scraping). */
  async asyncFetchControlStatus(
    devId: string,
    userDevice: UserDeviceInfo | null,
  ): Promise<JsonObject> {
    if (this.checkToken) {
      await this._checkToken();
    }

    const params: Record<string, string> = {
      devId,
      mqttDevice: "true",
    };
    if (userDevice) {
      params.dvcBrandCd = userDevice.dvcBrandCd;
      params.dvcTypeCd = userDevice.dvcTypeCd;
      params.prodName = userDevice.prodName;
    }

    const path = `${IocareApi.DEVICE_CONTROL}/${devId}/control`;
    const response = await this.getIocareApiEndpoint(path, TrCode.CONTROL_STATUS, params);

    if ("error" in response) {
      throw new CowayError(
        `Failed to get control status for device ${devId}: ${JSON.stringify(response.error)}`,
      );
    }

    return (response.data as JsonObject) ?? {};
  }

  /** Fetch air quality / home data from iocareapi (replaces HTML sensor scraping). */
  async asyncFetchAirHome(
    devId: string,
    userDevice: UserDeviceInfo | null,
  ): Promise<JsonObject> {
    if (this.checkToken) {
      await this._checkToken();
    }

    const params: Record<string, string> = {
      mqttDevice: "true",
    };
    if (userDevice) {
      params.barcode = userDevice.barcode;
      params.dvcBrandCd = userDevice.dvcBrandCd;
      params.prodName = userDevice.prodName;
      params.admdongCd = userDevice.admdongCd;
      params.stationCd = userDevice.stationCd;
      params.zipCode = "";
      params.resetDttm = userDevice.resetDttm;
      params.deviceType = userDevice.dvcTypeCd;
      params.orderNo = userDevice.ordNo;
      params.membershipYn = userDevice.membershipYn;
      params.selfYn = userDevice.selfManageYn;
    }

    const path = `${IocareApi.AIR_HOME}/${devId}/home`;
    const response = await this.getIocareApiEndpoint(path, TrCode.AIR_HOME, params);

    if ("error" in response) {
      throw new CowayError(
        `Failed to get air home data for device ${devId}: ${JSON.stringify(response.error)}`,
      );
    }

    return (response.data as JsonObject) ?? {};
  }

  /** Fetch Pre-filter and MAX2 filter states. */
  async asyncFetchFilterStatus(
    placeId: string,
    serial: string,
    name: string,
  ): Promise<FilterSupply[]> {
    if (this.checkToken) {
      await this._checkToken();
    }

    const base = this.tokenProvider ? Endpoint.BASE_URI : Endpoint.SECONDARY_BASE;
    const url = `${base}${Endpoint.PLACES}/${placeId}/devices/${serial}/supplies`;
    const headers: Record<string, string> = {
      region: "NUS",
      accept: "application/json, text/plain, */*",
      authorization: `Bearer ${this.accessToken}`,
      "accept-language": Header.COWAY_LANGUAGE,
      "user-agent": Header.HTML_USER_AGENT,
    };
    const params: Record<string, string> = {
      membershipYn: "N",
      ...(this.tokenProvider ? {} : { membershipType: "" }),
      langCd: Header.ACCEPT_LANG,
    };

    const response = await this.getEndpoint(url, headers, params);
    if ("error" in response) {
      throw new CowayError(
        `Failed to get filter status for purifier ${name}: ${JSON.stringify(response.error)}`,
      );
    }
    const rows = response.data?.suppliesList as FilterSupply[] | undefined;
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row && row.filterRemainStatus !== "NONE" &&
      row.filterRemainStatus !== "UNAVAILABLE");
  }

  /** Get the current timer setting. */
  async asyncFetchTimer(
    serial: string,
    name: string,
  ): Promise<PurifierTimerInfo> {
    if (this.tokenProvider) return {};
    if (this.checkToken) {
      await this._checkToken();
    }

    const url = `${Endpoint.SECONDARY_BASE}${Endpoint.AIR}/${serial}/timer`;
    const headers: Record<string, string> = {
      region: "NUS",
      accept: "application/json, text/plain, */*",
      authorization: `Bearer ${this.accessToken}`,
      "accept-language": Header.COWAY_LANGUAGE,
      "user-agent": Header.HTML_USER_AGENT,
    };

    const response = await this.getEndpoint(url, headers, null);
    if ("error" in response) {
      throw new CowayError(
        `Failed to get timer for purifier ${name}: ${JSON.stringify(response.error)}`,
      );
    }
    return (response.data as PurifierTimerInfo | undefined) ?? { offTimer: null };
  }

  /** Fetch device connection status via the IoT JSON API. */
  async asyncFetchDeviceConn(
    devId: string,
    userDevice: UserDeviceInfo | null,
  ): Promise<JsonObject> {
    if (this.checkToken) {
      await this._checkToken();
    }

    const params: Record<string, string> = {
      devId,
      mqttDevice: "true",
    };
    if (userDevice) {
      params.dvcBrandCd = userDevice.dvcBrandCd;
      params.dvcTypeCd = userDevice.dvcTypeCd;
      params.prodName = userDevice.prodName;
    }

    const response = await this.getIocareApiEndpoint(
      IocareApi.DEVICE_CONN,
      TrCode.DEVICE_CONN,
      params,
    );

    if ("error" in response) {
      throw new CowayError(
        `Failed to get device connection for ${devId}: ${JSON.stringify(response.error)}`,
      );
    }

    return (response.data as JsonObject) ?? {};
  }
}
