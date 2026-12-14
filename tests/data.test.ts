import { describe, expect, it, vi } from "vitest";

import { CowayError, RateLimited } from "../src/errors.js";
import { DeviceCollection } from "../src/devices/collection.js";
import { CowayControlClient } from "../src/devices/control.js";
import type {
  FilterSupply,
  PurifierDeviceSummary,
  PurifierTimerInfo,
  UserDeviceInfo,
} from "../src/devices/models.js";
import type { JsonObject } from "../src/types.js";
import {
  sampleControlResponse,
  sampleAirHomeResponse,
  sampleUserDevice,
} from "./fixtures.js";

function deferred<T>() {
  let resolve!: (value: T) => void;

  return {
    promise: new Promise<T>((fulfill) => {
      resolve = fulfill;
    }),
    resolve,
  };
}

describe("devices.refresh", () => {
  it("starts control, air, filter, and timer requests in parallel for each purifier", async () => {
    const client = new CowayControlClient({ username: "test", password: "test" });
    const device: PurifierDeviceSummary = {
      categoryName: "청정기",
      deviceSerial: "ABC123",
      dvcNick: "Living Room",
      modelCode: "AIRMEGA-250S",
      placeId: "place-001",
      productModel: "AIRMEGA-250S",
    };
    const calls: string[] = [];
    const controlRequest = deferred<JsonObject>();
    const airRequest = deferred<JsonObject>();
    const filterRequest = deferred<FilterSupply[]>();
    const timerRequest = deferred<PurifierTimerInfo>();

    const userDeviceMap = new Map<string, UserDeviceInfo>();
    userDeviceMap.set("ABC123", sampleUserDevice());

    vi.spyOn(client, "discover").mockResolvedValue([
      device,
    ]);
    vi.spyOn(client, "fetchMaintenanceNotice").mockResolvedValue(undefined);
    vi.spyOn(client, "fetchUserDeviceMap").mockResolvedValue(userDeviceMap);
    vi.spyOn(client, "fetchControlStatus").mockImplementation(async () => {
      calls.push("control");
      return controlRequest.promise;
    });
    vi.spyOn(client, "fetchAirHome").mockImplementation(async () => {
      calls.push("air");
      return airRequest.promise;
    });
    vi.spyOn(client, "fetchFilterStatus").mockImplementation(async () => {
      calls.push("filter");
      return filterRequest.promise;
    });
    vi.spyOn(client, "fetchTimer").mockImplementation(
      async () => {
        calls.push("timer");
        return timerRequest.promise;
      },
    );

    client.useTokenProvider(async () => "test");
    const pending = new DeviceCollection(client).refresh();

    await vi.waitFor(() => {
      expect(calls).toEqual(["control", "air", "filter", "timer"]);
    });

    controlRequest.resolve(sampleControlResponse());
    airRequest.resolve(sampleAirHomeResponse());
    filterRequest.resolve([]);
    timerRequest.resolve({ offTimer: null });

    const result = await pending;
    expect(result.purifiers.ABC123?.deviceAttr.name).toBe("Living Room");
    expect(result.purifiers.ABC123?.isOn).toBe(true);
    expect(result.purifiers.ABC123?.particulateMatter2_5).toBe(15);
  });
});

function mockPoll() {
  const client = new CowayControlClient({ username: "", password: "" });
  client.useTokenProvider(async () => "test");
  vi.spyOn(client, "fetchTimer").mockResolvedValue({});
  const dev = {
    categoryName: "청정기", deviceSerial: "one", dvcNick: "Room",
    modelCode: "250S", placeId: "1", productModel: "250S",
  };
  vi.spyOn(client, "discover").mockResolvedValue([dev, { ...dev, deviceSerial: "two" }]);
  vi.spyOn(client, "fetchMaintenanceNotice").mockResolvedValue(undefined);
  vi.spyOn(client, "fetchUserDeviceMap").mockResolvedValue(new Map());
  vi.spyOn(client, "fetchControlStatus").mockResolvedValue({ netStatus: "offline" });
  vi.spyOn(client, "fetchAirHome").mockResolvedValue({ filterList: [{ filterName: "Max2", filterPer: 61 }] });
  vi.spyOn(client, "fetchFilterStatus").mockResolvedValue([]);
  return client;
}

it("retains air data when supplies fail and distinguishes unknown from off", async () => {
  const client = mockPoll();
  vi.mocked(client.fetchFilterStatus).mockRejectedValue(new CowayError("timeout"));
  const result = await new DeviceCollection(client).refresh();
  expect(result.purifiers.one).toMatchObject({ isOn: null, networkStatus: false, max2Pct: 61 });
});

it("isolates device errors and propagates account failures", async () => {
  const client = mockPoll();
  vi.mocked(client.fetchControlStatus).mockRejectedValueOnce(new CowayError("offline"));
  const result = await new DeviceCollection(client).refresh();
  expect(result.failedDeviceIds).toEqual(["one"]);
  expect(Object.keys(result.purifiers)).toEqual(["two"]);
  vi.mocked(client.fetchAirHome).mockRejectedValueOnce(new RateLimited("back off"));
  await expect(new DeviceCollection(client).refresh()).rejects.toThrow(RateLimited);
});

it("reuses supplies for each device", async () => {
  const client = mockPoll();
  vi.mocked(client.fetchFilterStatus).mockResolvedValue([{ supplyNm: "Max2", filterRemain: 0 }]);
  await new DeviceCollection(client).refresh();
  const data = await new DeviceCollection(client).refresh();
  expect(data.purifiers.two.max2Pct).toBe(0);
  expect(client.fetchFilterStatus).toHaveBeenCalledTimes(2);
});

it("discovers without polling and refreshes just one device", async () => {
  const api = mockPoll();
  const devices = new DeviceCollection(api);
  const [first, second] = await devices.list();
  expect(api.fetchControlStatus).not.toHaveBeenCalled();
  expect(first.state).toBeNull();
  const state = await second.refresh();
  expect(api.fetchControlStatus).toHaveBeenCalledExactlyOnceWith("two", null);
  expect(second.state).toBe(state);
  vi.mocked(api.fetchControlStatus).mockRejectedValueOnce(new CowayError("offline"));
  await expect(second.refresh()).rejects.toThrow("offline");
  expect(second.state).toBe(state);
  expect(first.state).toBeNull();
  expect(api.discover).toHaveBeenCalledOnce();
});

it("binds only snapshots from the same client and retains the original target", async () => {
  const api = mockPoll();
  const devices = new DeviceCollection(api);
  const { purifiers } = await devices.refresh();
  const state = purifiers.two;
  expect(() => new DeviceCollection(mockPoll()).forState(state)).toThrow(CowayError);
  const send = vi.spyOn(api, "sendControl").mockResolvedValue(undefined);
  state.deviceAttr.deviceId = "one";
  const device = devices.forState(state);
  expect(device.state).toBe(state);
  await device.setPower(true);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ deviceId: "two" }), "0001", "1", "power");
  expect(api.discover).toHaveBeenCalledOnce();
  expect(api.fetchControlStatus).toHaveBeenCalledTimes(2);
});

it("rejects empty and wholly failed polls", async () => {
  const api = mockPoll();
  const devices = new DeviceCollection(api);
  vi.mocked(api.discover).mockResolvedValueOnce([]);
  await expect(devices.refresh()).rejects.toThrow("No purifiers");
  vi.mocked(api.fetchControlStatus).mockRejectedValue(new CowayError("offline"));
  await expect(devices.refresh()).rejects.toThrow("offline");
});

it("invalidates supplies only for the updated purifier", async () => {
  const api = mockPoll();
  const devices = new DeviceCollection(api);
  vi.mocked(api.fetchFilterStatus).mockResolvedValue([{ supplyNm: "Max2", filterRemain: 53 }]);
  const { purifiers } = await devices.refresh();
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ code: "S1000" }));
  try {
    await devices.forState(purifiers.two).setPrefilterCycle(3);
    await devices.refresh();
    expect(api.fetchFilterStatus).toHaveBeenCalledTimes(3);
    expect(api.fetchFilterStatus).toHaveBeenLastCalledWith("1", "two", "Room");
  } finally {
    fetch.mockRestore();
  }
});
