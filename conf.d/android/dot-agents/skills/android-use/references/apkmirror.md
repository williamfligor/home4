# Installing apps from APKMirror

## Why the phone's Chrome

APKMirror sits behind Cloudflare and rejects plain desktop `curl` (HTTP 403
"Just a moment..."). The phone's Chrome passes normally, so drive Chrome with
the mobile-mcp tools and let the phone download the bundle. Do not try to
scrape the site from the workstation.

## Navigation

1. Open the search page in phone Chrome with `mobile_open_url`:

    ```text
    https://www.apkmirror.com/?post_type=app_release&searchtype=apk&s=<query>
    ```

    On first use Chrome may show first-run prompts; tap **Stay signed out** and
    **No thanks** for notifications. Dismiss APKMirror's Premium banner and any
    full-page ad with their close controls.

2. Read the search results with `mobile_list_elements_on_screen`. Pick the
   exact app row (for example **Amazon Shopping** by Amazon Mobile LLC, not
   Amazon Business) and tap its title element. The page title and URL should
   now be the app release page.

3. Open the download page. From the release page the useful anchor is the
   **DOWNLOAD** tab or the version link; the APK variant URL ends in
   `-android-apk-download/`. The final download link has the form
   `/apk/<dev>/<app>/<release>/<file>-android-apk-download/download/?key=...`.

4. Loading that URL shows "Your download is starting..." and Chrome writes the
   file to `/sdcard/Download/`. Its name ends in `.apkm` (APKMirror's bundle
   format). Check until the file appears and has a stable size:

    ```sh
    adb -s <device> shell 'ls -lh /sdcard/Download/'
    ```

## How to avoid APKMirror's ad traps

- APKMirror injects large inline ads and full-page ad interstitials with labels
  like **Continue to Download** and **AdsBlocks**. They are ads, not the real
  download button.
- Prefer element refs whose text matches the real page (the app title, the
  version link, `download/` link) and re-list elements after closing an ad. If
  a click gets hijacked into a full-page ad, press `BACK` and inspect again.
- The real download button points at the same APKMirror host and contains
  `/download/?key=` (or `/wp-content/themes/APKMirror/download.php?...`). An
  ad points at a different domain or `AdsBlocks.com`.
- When WebView accessibility hides hrefs, `adb forward tcp:9222
localabstract:chrome_devtools_remote` lets a temporary Node script query
  `http://127.0.0.1:9222/json` and evaluate `document.querySelectorAll('a')`
  with `Runtime.evaluate`. Remove the forward when done. This is only to read
  link targets; prefer on-screen controls for actual taps.

## Installing the `.apkm` bundle

An `.apkm` is a zip, not an APK. It contains `base.apk`, ABI splits, density
splits, and `info.json` with the package name (`pname`), version, arches, and
dpis. Never install it with plain `adb install`.

Use `scripts/install_apkm.py` from the skill directory:

```sh
python3 scripts/install_apkm.py --device <device> --delete-download
```

The script:

1. Pulls the newest `/sdcard/Download/*.apkm` when no local file is given.
2. Extracts it to a temporary directory and reads `info.json`.
3. Gets the device ABI list (`ro.product.cpu.abilist`) and density
   (`wm density` / `ro.sf.lcd_density`). Density buckets map as ldpi=120,
   mdpi=160, tvdpi=213, hdpi=240, xhdpi=320, xxhdpi=480, xxxhdpi=640; pick the
   closest available bucket. For the Galaxy S24 Ultra, density 450 selects
   `xxhdpi` (480).
4. Runs `adb install-multiple -r` with `base.apk`, the matching
   `split_config.<abi>.apk`, the matching density split, and any feature split
   (non-config split). Do not pass other ABI or density splits: the installer
   rejects conflicting config splits and they waste space.
5. Verifies the package with `pm list packages` and `dumpsys package`, and
   can remove the remote `.apkm` with `--delete-download`.

Manual equivalent for an arm64 device at 450 dpi:

```sh
unzip -q app.apkm -d bundle
adb -s <device> install-multiple -r \
  bundle/base.apk \
  bundle/split_config.arm64_v8a.apk \
  bundle/split_config.xxhdpi.apk
```

## After install

- Verify package and version:
    ```sh
    adb -s <device> shell pm list packages | grep <package>
    adb -s <device> shell dumpsys package <package> | grep -E 'versionName|versionCode'
    ```
- Launch via `mobile_launch_app` and confirm `mobile_get_foreground_app`.
- Expect first-launch permission and sign-in screens. Deny optional permissions
  and skip sign-in when offered unless the user asks otherwise.
- Clean up temporary files and the downloaded `.apkm` unless the user wants to
  keep them.
