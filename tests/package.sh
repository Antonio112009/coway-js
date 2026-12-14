#!/usr/bin/env bash
# Install the actual tarball in a clean consumer project.
set -euo pipefail
root="$PWD"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=$(npm pack --silent --pack-destination "$work")
cd "$work"
echo '{"private":true}' > package.json
npm install --ignore-scripts --no-audit --no-fund "./$archive"
for ext in mts cts; do
  cat > "consumer.$ext" <<'TS'
import { CowayClient, DeviceCollection, PurifierDevice, LightMode } from "coway-js";
export async function example(client: CowayClient): Promise<PurifierDevice[]> {
  const devices: DeviceCollection = client.devices;
  for (const state of Object.values((await devices.refresh()).purifiers)) {
    const device = devices.forState(state);
    await device.setSpeed(2);
    if (device.capabilities.lightModes.includes(LightMode.AQI_OFF)) {
      await device.setLightMode(LightMode.AQI_OFF);
    }
    // @ts-expect-error API removed in 2.0
    await client.asyncSetPower(state.deviceAttr, true);
  }
  return devices.list();
}
TS
done
"$root/node_modules/.bin/tsc" --ignoreConfig --strict --module nodenext --target esnext --noEmit consumer.mts consumer.cts
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as esm from "coway-js";
const require = createRequire(import.meta.url);
for (const api of [esm, require("coway-js")]) {
  const client = api.CowayClient.fromTokenProvider(async () => "sample");
  assert.equal(api.VERSION, require("coway-js/package.json").version);
  assert.ok(client.devices instanceof api.DeviceCollection);
  assert.equal(typeof api.PurifierDevice.prototype.setSpeed, "function");
  assert.equal("asyncSetPower" in client, false);
  await client.close();
}
JS
