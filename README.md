# coway-js

[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

Typed async client for Coway AIRMEGA devices through [Coway IoCare](https://iocare.com/), built with TypeScript.

> TypeScript port of [pycoway](https://github.com/antonio112009/pycoway).

## Features

- Async API built on the native `fetch` API (Node.js 22+)
- Fully typed interfaces for purifier state
- Device control: power, fan speed, light, timers, modes, button lock, and more
- Air-quality readings: PM2.5, PM10, CO₂, VOC, AQI
- Filter health monitoring: pre-filter, MAX2, and odor filter with detailed supply info
- Automatic token and session management
- Dual ESM/CJS output via [tsup](https://tsup.egoist.dev/)
- Tests with [Vitest](https://vitest.dev/)

## Requirements

- Node.js 22.18+, 24.11+ or 26+
- A Coway IoCare account with at least one registered purifier

## Installation

```bash
npm install https://github.com/Antonio112009/coway-js/releases/download/v2.0.0/coway-js-2.0.0.tgz
```

## Quick Start

```typescript
import { CowayClient } from "coway-js";

const client = new CowayClient("email@example.com", "password");

try {
  await client.login();
  const data = await client.devices.refresh();

  for (const [deviceId, purifier] of Object.entries(data.purifiers)) {
    console.log(`${purifier.deviceAttr.name} (${deviceId})`);
    console.log(`  Power: ${purifier.isOn == null ? "Unknown" : purifier.isOn ? "On" : "Off"}`);
    console.log(`  Fan Speed: ${purifier.fanSpeed}`);
    console.log(`  PM2.5: ${purifier.particulateMatter2_5}`);
    console.log(`  AQI: ${purifier.airQualityIndex}`);
  }
} finally {
  await client.close();
}
```

### Using a runtime or compiler with `await using` support

```typescript
import { CowayClient } from "coway-js";

await using client = new CowayClient("email@example.com", "password");
await client.login();
const data = await client.devices.refresh();
```

## Skipping Password Change Prompt

Coway requires users to change their password every 60 days. To skip this prompt:

```typescript
const client = new CowayClient("email@example.com", "password", {
  skipPasswordChange: true,
});
await client.login();
```

## Device control

Call `client.devices.list()` for discovery without polling every room. Identify
the purifier by its stable device ID. This example reads and controls only the
selected device.

```typescript
import { CowayClient, LightMode } from "coway-js";

async function configure(client: CowayClient, deviceId: string) {
  const devices = await client.devices.list();
  const device = devices.find(item => item.attributes.deviceId === deviceId);
  if (!device) throw new Error("Purifier not found");

  const state = await device.refresh();
  if (state.isOn === false) await device.setPower(true);
  await device.setMode("auto");
  if (device.capabilities.lightModes.includes(LightMode.AQI_OFF)) {
    await device.setLightMode(LightMode.AQI_OFF);
  }
}
```

For account-wide polling, reuse a snapshot from the same client. The synchronous
`forState` method makes no network requests. Pass the original object. A copy,
a JSON round trip or a snapshot from another client will be rejected.

```typescript
const { purifiers, failedDeviceIds } = await client.devices.refresh();
const state = purifiers[deviceId];
if (state) {
  const device = client.devices.forState(state);
  await device.setSpeed(2);
}
```

Commands leave `device.state` unchanged. Call `await device.refresh()` after the
purifier has applied a command. A failed refresh preserves the last good state.

## Migrating from 1.x to 2.0

Version 2 removes client-level device methods without a deprecation period.
Keep the existing login and close calls. Await each replacement below.

| Old client method | Replacement | Values or result |
|---|---|---|
| `asyncGetPurifiers` | `client.devices.list()` | Array of `PurifierDevice` objects |
| `asyncGetPurifiersData` | `client.devices.refresh()` | Account snapshot with partial failures |
| `asyncSetPower` | `device.setPower(true)` | Boolean |
| `asyncSetFanSpeed` | `device.setSpeed(2)` | Number 1, 2 or 3 |
| `asyncSetAutoMode`, `asyncSetNightMode`, `asyncSetEcoMode`, `asyncSetRapidMode` | `device.setMode("auto")` | Check `device.capabilities.modes` |
| `asyncSetLight` | `device.setLight(true)` | Boolean with model-specific encoding |
| `asyncSetLightMode` | `device.setLightMode(LightMode.OFF)` | Multi-mode models only |
| `asyncSetTimer` | `device.setTimer(120)` | 0, 60, 120, 240 or 480 minutes. Zero cancels the timer |
| `asyncSetSmartModeSensitivity` | `device.setSensitivity(2)` | 1 sensitive, 2 moderate, 3 insensitive |
| `asyncSetButtonLock` | `device.setButtonLock(true)` | Boolean |
| `asyncChangePrefilterSetting` | `device.setPrefilterCycle(3)` | 2, 3 or 4 weeks |
| `asyncFetchControlStatus` | `device.controlStatus()` | Raw control payload |
| `asyncServerMaintenanceNotice` | `client.checkMaintenance()` | Latest maintenance notice or null |

Raw device, air, filter, timer and connection helpers are internal. Use
`device.refresh()` for typed readings. Use the typed controls above in place
of `asyncControlPurifier`. The client no longer accepts raw control codes.

## Data Model

`await client.devices.refresh()` returns a `PurifierData` object containing a `purifiers` record keyed by device ID.

Each `CowayPurifier` includes:

### Device Identity

| Field | Type | Description |
|---|---|---|
| `deviceAttr` | `DeviceAttributes` | Device ID, model, name, place ID |
| `mcuVersion` | `string \| null` | Firmware version |
| `networkStatus` | `boolean \| null` | Network connectivity |

### Control State

| Field | Type | Description |
|---|---|---|
| `isOn` | `boolean \| null` | Power state |
| `autoMode` | `boolean \| null` | Auto mode |
| `ecoMode` | `boolean \| null` | Eco mode |
| `nightMode` | `boolean \| null` | Night mode |
| `rapidMode` | `boolean \| null` | Rapid mode |
| `fanSpeed` | `number \| null` | Fan speed level |
| `lightOn` | `boolean \| null` | Light state |
| `lightMode` | `number \| null` | Device-specific light mode |
| `buttonLock` | `number \| null` | Button lock state |
| `smartModeSensitivity` | `number \| null` | Smart mode sensitivity level |
| `timer` | `string \| null` | Configured off timer |
| `timerRemaining` | `number \| null` | Remaining timer (minutes) |

### Air Quality

| Field | Type | Description |
|---|---|---|
| `particulateMatter2_5` | `number \| null` | PM2.5 (μg/m³) |
| `particulateMatter10` | `number \| null` | PM10 (μg/m³) |
| `carbonDioxide` | `number \| null` | CO₂ (ppm) |
| `volatileOrganicCompounds` | `number \| null` | VOC level |
| `airQualityIndex` | `number \| null` | AQI value |
| `aqGrade` | `number \| null` | Air quality grade |
| `luxSensor` | `number \| null` | Ambient light sensor |

### Filter Health

| Field | Type | Description |
|---|---|---|
| `preFilterPct` | `number \| null` | Pre-filter remaining (%) |
| `preFilterChangeFrequency` | `number \| null` | Wash frequency (weeks) |
| `max2Pct` | `number \| null` | MAX2 filter remaining (%) |
| `odorFilterPct` | `number \| null` | Odor filter remaining (%) |
| `filters` | `FilterInfo[] \| null` | Detailed info for each filter/supply |

### FilterInfo

| Field | Type | Description |
|---|---|---|
| `name` | `string \| null` | Filter name |
| `filterRemain` | `number \| null` | Filter life remaining (%) |
| `filterRemainStatus` | `string \| null` | Status: `INITIAL`, `AVAILABLE`, or `REPLACE` |
| `replaceCycle` | `number \| null` | Replacement cycle value |
| `replaceCycleUnit` | `string \| null` | Cycle unit: `W` (weeks) or `M` (months) |
| `lastDate` | `string \| null` | Last filter change date |
| `nextDate` | `string \| null` | Next recommended change date |
| `pollutants` | `string[]` | Pollutants the filter targets |
| `description` | `string \| null` | What the filter removes |
| `preFilter` | `boolean` | Whether this is a pre-filter |
| `serverReset` | `boolean` | Whether the filter can be reset remotely |

## Exceptions

Catch `CowayError` for service and validation errors. Native fetch errors and timeouts may also propagate.

```typescript
import { AuthError, CowayError, PasswordExpired } from "coway-js";
```

| Error | Description |
|---|---|
| `CowayError` | Base error for all library errors |
| `AuthError` | Authentication failed |
| `PasswordExpired` | Coway requires a password change |
| `ServerMaintenance` | Coway API is under maintenance |
| `RateLimited` | Coway temporarily blocked the account |
| `NoPlaces` | No places configured in the IoCare account |
| `NoPurifiers` | No air purifiers found |

## Development

```bash
git clone https://github.com/antonio112009/coway-js.git
cd coway-js
npm ci
npm run build
npm run check:package
npm test
npm run lint
```

## License

[MIT](LICENSE)

## Polling and authentication

Results include failedDeviceIds when individual devices cannot be read. An
account error or failure of every device rejects the poll. Missing power
readings are null. Supply information is cached for up to ten minutes.

CowayClient.fromTokenProvider(getValidToken) accepts an asynchronous function
returning a valid bearer token. The host manages expiry and refresh. This is
an adapter for applications with an existing token provider. Registration and
the official Coway device authorization flow are pending provider documentation.

Run npm test for offline tests. Live tests require explicit COWAY_LIVE_TESTS=1
and local credentials. The control suite can change real device settings.
