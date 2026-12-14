import { describe, expect, it, vi } from "vitest";

import { CowayError, RateLimited } from "../src/errors.js";
import { CowayClient } from "../src/client.js";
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

describe("asyncGetPurifiersData", () => {
  it("starts control, air, filter, and timer requests in parallel for each purifier", async () => {
    const client = new CowayClient("user@example.com", "s3cret");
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

    vi.spyOn(client as never, "asyncGetPurifiers" as never).mockResolvedValue([
      device,
    ] as never);
    vi.spyOn(
      client as never,
      "asyncServerMaintenanceNotice" as never,
    ).mockResolvedValue(undefined as never);
    vi.spyOn(
      client as never,
      "asyncFetchUserDeviceMap" as never,
    ).mockResolvedValue(userDeviceMap as never);
    vi.spyOn(
      client as never,
      "asyncFetchControlStatus" as never,
    ).mockImplementation(async () => {
      calls.push("control");
      return controlRequest.promise as never;
    });
    vi.spyOn(
      client as never,
      "asyncFetchAirHome" as never,
    ).mockImplementation(async () => {
      calls.push("air");
      return airRequest.promise as never;
    });
    vi.spyOn(
      client as never,
      "asyncFetchFilterStatus" as never,
    ).mockImplementation(async () => {
      calls.push("filter");
      return filterRequest.promise as never;
    });
    vi.spyOn(client as never, "asyncFetchTimer" as never).mockImplementation(
      async () => {
        calls.push("timer");
        return timerRequest.promise as never;
      },
    );

    (client as unknown as { places: { placeId: string; deviceCnt: number }[] }).places = [
      { placeId: "place-001", deviceCnt: 1 },
    ];

    vi.spyOn(client as never, "getPurifierHtml" as never).mockResolvedValue("" as never);
    const pending = client.asyncGetPurifiersData();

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
  const client = CowayClient.fromTokenProvider(async () => "test");
  const dev = {
    categoryName: "청정기", deviceSerial: "one", dvcNick: "Room",
    modelCode: "250S", placeId: "1", productModel: "250S",
  };
  vi.spyOn(client, "asyncGetPurifiers").mockResolvedValue([dev, { ...dev, deviceSerial: "two" }]);
  vi.spyOn(client, "asyncServerMaintenanceNotice").mockResolvedValue(undefined);
  vi.spyOn(client, "asyncFetchUserDeviceMap").mockResolvedValue(new Map());
  vi.spyOn(client, "asyncFetchControlStatus").mockResolvedValue({ netStatus: "offline" });
  vi.spyOn(client, "asyncFetchAirHome").mockResolvedValue({ filterList: [{ filterName: "Max2", filterPer: 61 }] });
  vi.spyOn(client, "asyncFetchFilterStatus").mockResolvedValue([]);
  return client;
}

it("retains air data when supplies fail and distinguishes unknown from off", async () => {
  const client = mockPoll();
  vi.mocked(client.asyncFetchFilterStatus).mockRejectedValue(new CowayError("timeout"));
  const result = await client.asyncGetPurifiersData();
  expect(result.purifiers.one).toMatchObject({ isOn: null, networkStatus: false, max2Pct: 61 });
});

it("isolates device errors and propagates account failures", async () => {
  const client = mockPoll();
  vi.mocked(client.asyncFetchControlStatus).mockRejectedValueOnce(new CowayError("offline"));
  const result = await client.asyncGetPurifiersData();
  expect(result.failedDeviceIds).toEqual(["one"]);
  expect(Object.keys(result.purifiers)).toEqual(["two"]);
  vi.mocked(client.asyncFetchAirHome).mockRejectedValueOnce(new RateLimited("back off"));
  await expect(client.asyncGetPurifiersData()).rejects.toThrow(RateLimited);
});

it("reuses supplies for each device", async () => {
  const client = mockPoll();
  vi.mocked(client.asyncFetchFilterStatus).mockResolvedValue([{ supplyNm: "Max2", filterRemain: 0 }]);
  await client.asyncGetPurifiersData();
  const data = await client.asyncGetPurifiersData();
  expect(data.purifiers.two.max2Pct).toBe(0);
  expect(client.asyncFetchFilterStatus).toHaveBeenCalledTimes(2);
});
