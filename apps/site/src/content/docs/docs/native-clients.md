---
title: Mobile and desktop clients
description: Reach the mock server from iOS, Android and desktop apps, and generate serializable models for them.
---

`laqi` listens on `127.0.0.1:8000` by default. That address means "this
machine", so it only works for a client running on the same machine and
network stack as laqi. A simulator, an emulator or a phone sees a different
"this machine", and both iOS and Android block plain HTTP by default. This
page maps each client to the address it can reach, and shows the one
transport exception each platform needs.

## Which address to use

| Client                      | Address                    | How laqi starts       |
| --------------------------- | -------------------------- | --------------------- |
| iOS simulator               | `http://127.0.0.1:8000`    | `laqi`                |
| Android emulator            | `http://10.0.2.2:8000`     | `laqi`                |
| Genymotion                  | `http://10.0.3.2:8000`     | `laqi`                |
| Physical device, same Wi-Fi | `http://LAN_IP:8000`       | `laqi --host 0.0.0.0` |
| Any network                 | the printed `https://` URL | `laqi --share`        |

The Android emulator and Genymotion forward `10.0.2.2` and `10.0.3.2` to the
host's loopback, so laqi can stay on its default address. A phone on the
same Wi-Fi needs laqi bound to an address it can reach, and `LAN_IP` is your
computer's address on that network. A phone on another network, or one you
do not trust the Wi-Fi of, needs `--share`.

### What each option exposes

- **`--host 0.0.0.0`** serves your mocks, unauthenticated, to every host that
  can reach your machine. laqi does not mount the panel or the control plane
  there, so `/__laqi` answers 404, but the mocks themselves are open. Use it
  only on a network you trust.
- **`--share`** opens a public `https://` URL through a tunnel. Every mock
  request needs `Authorization: Bearer <token>` unless you pass `--public`,
  which removes the token. The panel and control plane stay on the local
  listener. See [Sharing it publicly](/docs/panel/#sharing-it-publicly).

## iOS: App Transport Security

App Transport Security (ATS) blocks plain `http://` requests. For a local
mock server, allow local networking in the app's `Info.plist`:

```xml
<key>NSAppTransportSecurity</key>
<dict>
  <key>NSAllowsLocalNetworking</key>
  <true/>
</dict>
```

Use this key and nothing broader. Do not set `NSAllowsArbitraryLoads`: it
turns ATS off for every request the app makes. If you reach laqi through a
qualified LAN hostname instead of an IP address, that hostname may also need
its own `NSExceptionDomains` entry. The `--share` URL is HTTPS, so it needs
no exception at all.

A physical device that reaches a host on your LAN also needs local network
access. On iOS 14 and later, add `NSLocalNetworkUsageDescription` to
`Info.plist`, and accept the Local Network prompt the first time the app
connects. `NSAllowsLocalNetworking` only lifts the ATS block; it does not
grant local network access. The simulator does not need the local network
key.

```xml
<key>NSLocalNetworkUsageDescription</key>
<string>REPLACE: why the app connects to your local network</string>
```

## Android: cleartext traffic

Android blocks cleartext HTTP from API 28 on. Allow it for the emulator
address only, in a debug build. Create
`src/debug/res/xml/network_security_config.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">10.0.2.2</domain>
  </domain-config>
</network-security-config>
```

Then point the debug manifest at it, in the app module's
`src/debug/AndroidManifest.xml`:

```xml
<application android:networkSecurityConfig="@xml/network_security_config" />
```

Keep both files under `src/debug` so the exception never ships in a release
build. Do not set `usesCleartextTraffic` in the main manifest. For a
physical device on `--host 0.0.0.0`, or Genymotion, add that address as
another `<domain>` entry in the same debug file. The `--share` URL is HTTPS
and needs no exception.

## Desktop apps and typed models

Electron and Tauri load web content, so they use the web address, `http://127.0.0.1:8000`,
and the same browser CORS rules as any web page. SwiftUI and Compose Desktop
are native, so they get models from the native presets.

For a native client, ask for the model rather than writing it by hand:

- `get_types` returns Swift `Codable`, Kotlin `@Serializable` and Dart
  `@JsonSerializable()` models by default.
- `get_languages` lists every target, with the preset it prints by default and
  the options it accepts. Call it when you are unsure of a language name.
- Pass `typesOnly: true` to get plain declarations instead of serializable
  ones.
- Dart models need `build_runner` to generate the `json_serializable` code.
- Kotlin maps dates to `java.time.OffsetDateTime`, which needs Android API 26+
  or core library desugaring.

The [data generators](/docs/data-generators/) page covers the other
languages, and [Using laqi with AI agents](/docs/ai-agents/) covers the MCP
tools.
