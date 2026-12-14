import { CommandCode, LightMode, type LightModeValue } from "../constants.js";
import { CowayError, NoPurifiers } from "../errors.js";
import { capabilitiesFor, type DeviceCapabilities, type FanSpeed, type PurifierMode } from "./capabilities.js";
import type { CowayControlClient } from "./control.js";
import { isLocalFailure, type InventoryEntry } from "./data.js";
import type { CowayPurifier, DeviceAttributes, PurifierData } from "./models.js";

const modeCodes = { auto: "1", night: "2", rapid: "5", eco: "6" } as const;

function checkBoolean(enabled: boolean): void {
  if (typeof enabled !== "boolean") throw new CowayError("Expected a boolean");
}

type Snapshots = WeakMap<CowayPurifier, InventoryEntry>;

/** Device handles never expose the account session or raw discovery metadata. */
export class PurifierDevice {
  readonly #api: CowayControlClient;
  readonly #entry: InventoryEntry;
  readonly #snapshots: Snapshots;
  #state: CowayPurifier | null;
  readonly attributes: Readonly<DeviceAttributes>;

  constructor(api: CowayControlClient, entry: InventoryEntry, snapshots: Snapshots, state: CowayPurifier | null = null) {
    this.#api = api;
    this.#entry = entry;
    this.#snapshots = snapshots;
    this.#state = state;
    const { dev, metadata } = entry;
    this.attributes = Object.freeze({
      deviceId: dev.deviceSerial,
      name: dev.dvcNick,
      placeId: dev.placeId,
      model: metadata?.prodName ?? null,
      modelCode: dev.productModel,
      productName: metadata?.prodName ?? null,
      code: dev.modelCode,
    });
  }

  get name(): string | null { return this.attributes.name; }
  get state(): CowayPurifier | null { return this.#state; }
  get capabilities(): DeviceCapabilities { return capabilitiesFor(this.attributes); }

  /** Replace the last good state only after all required requests succeed. */
  async refresh(): Promise<CowayPurifier> {
    const state = await this.#api.readDevice(this.#entry);
    this.#snapshots.set(state, this.#entry);
    this.#state = state;
    return state;
  }

  controlStatus(): Promise<Record<string, unknown>> {
    return this.#api.fetchControlStatus(this.#entry.dev.deviceSerial, this.#entry.metadata);
  }

  async setPower(enabled: boolean): Promise<void> {
    checkBoolean(enabled);
    await this.#api.sendControl(this.attributes, CommandCode.POWER, enabled ? "1" : "0", "power");
  }

  async setSpeed(speed: FanSpeed): Promise<void> {
    if (!this.capabilities.fanSpeeds.includes(speed)) throw new CowayError("Invalid fan speed");
    await this.#api.sendControl(this.attributes, CommandCode.FAN_SPEED, String(speed), "fan speed");
  }

  async setMode(mode: PurifierMode): Promise<void> {
    const activeEco = this.state?.ecoMode || this.state?.fanSpeed === 9;
    if (!this.capabilities.modes.includes(mode) && !(mode === "eco" && activeEco)) {
      throw new CowayError("Unsupported purifier mode");
    }
    await this.#api.sendControl(this.attributes, CommandCode.MODE, modeCodes[mode], mode + " mode");
  }

  async setLight(enabled: boolean): Promise<void> {
    checkBoolean(enabled);
    if (this.capabilities.lightModes.length > 2) {
      return this.setLightMode(enabled ? LightMode.ON : LightMode.OFF);
    }
    await this.#api.sendControl(this.attributes, CommandCode.LIGHT, enabled ? "2" : "0", "light");
  }

  async setLightMode(mode: LightModeValue): Promise<void> {
    const { lightModes } = this.capabilities;
    if (lightModes.length <= 2 || !lightModes.includes(mode)) throw new CowayError("Unsupported light mode");
    await this.#api.sendControl(this.attributes, CommandCode.LIGHT, mode, "light mode");
  }

  async setTimer(minutes: 0 | 60 | 120 | 240 | 480): Promise<void> {
    if (![0, 60, 120, 240, 480].includes(minutes)) throw new CowayError("Invalid timer");
    await this.#api.sendControl(this.attributes, CommandCode.TIMER, String(minutes), "timer");
  }

  async setSensitivity(level: 1 | 2 | 3): Promise<void> {
    if (![1, 2, 3].includes(level)) throw new CowayError("Invalid sensitivity");
    await this.#api.sendControl(this.attributes, CommandCode.SMART_SENSITIVITY, String(level), "sensitivity");
  }

  async setButtonLock(enabled: boolean): Promise<void> {
    checkBoolean(enabled);
    await this.#api.sendControl(this.attributes, CommandCode.BUTTON_LOCK, enabled ? "1" : "0", "button lock");
  }

  async setPrefilterCycle(weeks: 2 | 3 | 4): Promise<void> {
    if (![2, 3, 4].includes(weeks)) throw new CowayError("Invalid prefilter cycle");
    await this.#api.changePrefilterSetting(this.attributes, weeks);
  }
}

export class DeviceCollection {
  readonly #api: CowayControlClient;
  readonly #snapshots: Snapshots = new WeakMap();

  constructor(api: CowayControlClient) {
    this.#api = api;
  }

  /** Discover devices without fetching measurements. */
  async list(): Promise<PurifierDevice[]> {
    const entries = await this.#api.inventory();
    return entries.map(entry => new PurifierDevice(this.#api, entry, this.#snapshots));
  }

  /** Reuse a state from this account without rediscovery. */
  forState(state: CowayPurifier): PurifierDevice {
    const entry = this.#snapshots.get(state);
    if (!entry) throw new CowayError("Expected a snapshot from this client");
    return new PurifierDevice(this.#api, entry, this.#snapshots, state);
  }

  /** Read two devices at a time, keeping account-wide failures fatal. */
  async refresh(): Promise<PurifierData> {
    const devices = await this.list();
    if (!devices.length) throw new NoPurifiers("No purifiers found for this account");
    await this.#api.checkMaintenance();
    const purifiers: Record<string, CowayPurifier> = Object.create(null);
    const failedDeviceIds: string[] = [];
    let firstFailure: unknown;

    for (let i = 0; i < devices.length; i += 2) {
      const batch = devices.slice(i, i + 2);
      const results = await Promise.allSettled(batch.map(device => device.refresh()));
      for (const [index, result] of results.entries()) {
        const serial = batch[index].attributes.deviceId;
        if (!serial) throw new CowayError("Missing device ID");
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
}
