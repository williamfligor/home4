---
name: android-use
description: Drive the Android phone with the mobile-mcp tools and adb, including tapping through apps, searching the web in Chrome, taking screenshots, diagnosing wireless ADB, and sideloading apps from APKMirror. Use whenever the user asks to do something on the Android phone or device, open or install an app, browse or search on the phone, inspect what is on screen, or test the mobile device setup.
compatibility: Requires mobile-mcp (mcp-server-mobile) and adb on PATH; both are installed by the conf.d/ai mise bundle.
---

# Android use

The phone is driven through the `mcp__mobile_mcp` namespace (MCP server name
`mobile-mcp`) plus `adb` over wireless debugging. Prefer the MCP tools over raw
`adb shell input` so element refs and UI state stay readable.

## Start here

1. Discover the device with `mobile_list_available_devices` (or `adb devices`).
   There is no implicit current device: pass the returned device id to every
   later call. The paired phone appears as `<ip>:5555` while its wireless
   ADB session is up.
2. Confirm the foreground app with `mobile_get_foreground_app`, then read the
   screen with `mobile_list_elements_on_screen`. Re-list after navigation or a
   layout change; element refs expire when the screen changes.
3. Act on an element by ref (`@e12`) with
   `mobile_click_on_screen_at_coordinates`. Prefer refs over coordinates from a
   screenshot. Use `mobile_take_screenshot` for visual checks or when an element
   is missing from the hierarchy, and `mobile_press_button` for BACK/HOME.
4. After launching an app or opening a URL, wait a few seconds before reading
   the screen again. Group known tap/type sequences with `mobile_batch_commands`
   when it is available.
5. Check `isError` and the foreground app after actions. In Chrome, WebView
   accessibility exposes page text and buttons, but hrefs are hidden; when the
   UI or an ad overlay makes navigation flaky, inspect links through Chrome's
   remote-debugging socket (see `references/apkmirror.md`).

## Apps and permissions

- Google Play Store and Galaxy Store both require an account sign-in on this
  phone, and the spare phone has no accounts. When no account is available,
  download the app from APKMirror in the phone's Chrome and sideload it; the
  full workflow is in `references/apkmirror.md`.
- On first launch, Android may show a permission dialog and the app may show
  sign-in/onboarding screens. Deny optional permissions (for example
  notifications) unless the user asks for them, and skip sign-in when the app
  offers it. Tell the user what you chose.
- Do not place orders, send messages, change accounts, or make other
  destructive/state-changing actions unless the user asked for them.

## Sideloading APKs

- APKMirror now serves many apps as an APK bundle: a `.apkm` zip containing
  `base.apk` plus ABI and density splits. A single `adb install` will not work
  on it.
- After Chrome downloads the `.apkm` to `/sdcard/Download/`, run
  `scripts/install_apkm.py --device <id> --delete-download` from this skill. It
  pulls the newest bundle, reads `info.json`, selects the base APK and the
  splits matching the device's ABI and density, installs them with
  `adb install-multiple`, verifies the package, and cleans up.
- If installing manually: extract the `.apkm`, take `base.apk`, the matching
  `split_config.<abi>.apk`, and one matching density split such as
  `split_config.xxhdpi.apk`; include only one ABI split and one density split.
  Installing all splits conflicts and installs unused ABIs/densities.
- Verify with `adb shell pm list packages | grep <package>` and
  `adb shell dumpsys package <package>`, then launch with `mobile_launch_app`
  and confirm the foreground app.
- Remove the downloaded `.apkm` from the phone and temporary extraction files
  when done unless the user wants to keep them.
