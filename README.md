# Check Engine (AppADay 233)

Connects your phone to a Bluetooth LE car code reader, finds out why the check engine light is on and explains it in plain words.

**Live:** https://augustineiacopelli.github.io/appaday-233-check-engine/

**Tested on simulated cars so far, not yet on a real one.**

## What it does

A verdict first (pull over now, get it checked this week, or it can wait), then one card per code with what it means, what to do, a rough US cost range and what to tell the mechanic. It also saves and shares a report, shows live gauges, and clears codes after a three step warning. Without a reader you can try a simulated car or type codes in.

## Early warnings

Each scan also looks for trouble before the light comes on: pending codes, fuel trim, charging voltage, coolant temperature, the car's own self test results (mode 06, CAN cars) including misfire counts, and changes since the last scan of the same car. For the full check, start the engine and let it warm up. "Close to the limit" and the misfire comparison are this app's own rules, not a standard. A scan cannot see brake pads, tires, oil or other fluids, belts, hoses or suspension.

## Email the report

On the Report screen, "Email me this report" opens a draft in your mail app. You tap Send. The VIN is left out. Not yet tried on an iPhone.

## Where it works

Chrome on Android, Windows or a Mac. On iPhone and iPad use the free [Bluefy](https://apps.apple.com/app/id1492822055) browser: Safari and home screen web apps (including the AppADay portal) cannot use Bluetooth, so the app offers a button that reopens it in Bluefy. That button relies on a Bluefy link form that its maker does not document. If it does nothing, copy the page link and paste it into Bluefy.

Wi-Fi readers do not work, because browsers do not allow web pages to talk to them.

## Readers

OBDLink CX is the surest match because its maker publishes how to talk to it. Veepeak OBDCheck BLE+ and other Bluetooth LE readers are likely to work but are not proven here.

## Privacy

Codes, reports, the VIN and your email address stay on the phone. Nothing is sent unless you send it.

## Limits

Standard engine and emissions codes, mostly US cars from 1996 on. No airbag or brake computers, no maker-only data. Costs and gauge warnings are rough rules of thumb. It does not replace a mechanic.

## Files

`index.html` is the whole app. `node test.js` checks it.

Part of [AppADay](https://augustineiacopelli.github.io/appaday/).
