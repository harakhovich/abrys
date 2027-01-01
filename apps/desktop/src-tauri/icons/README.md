# macOS application icon

`icon.icns` is generated from `../../macos-icon.icon`, an editable Apple Icon Composer document. Its artwork is an unchanged copy of `../../app-icon.png`.

The original artwork has large transparent margins. On macOS 26, IconServices treated that inset image as a foreground symbol and placed it on a white tile. The macOS composition enlarges the original artwork to fill the native rounded mask and uses its navy color behind it. Windows/Linux assets retain their original composition.

The full-bleed Icon Composer export is not a ready-to-use legacy ICNS image. `../../scripts/buildMacosIcon.swift` places its rounded body into an **824×824** area centered on a transparent **1024×1024** canvas, then creates every standard/Retina representation (16, 32, 128, 256, 512 points at 1×/2×). Insets are rounded to whole pixels: 2 px at 16 px, 3 at 32, 13 at 128, 25 at 256, and 100 at 1024. These match the measured native Notes ICNS geometry instead of a guessed percentage reduction.

References: [Apple Icon Composer: 1024 px canvas and system masking](https://developer.apple.com/documentation/xcode/creating-your-app-icon-using-icon-composer), [Apple: ICNS representations and iconutil](https://developer.apple.com/library/archive/documentation/GraphicsAnimation/Conceptual/HighResolutionOSX/Optimizing/Optimizing.html). The 824 px legacy body is a packaging target verified against system icons, not an additional inset applied inside the Icon Composer document.

To regenerate on a Mac with Xcode and Icon Composer, from the repository root:

```bash
icon_tool="$(xcode-select -p)/../Applications/Icon Composer.app/Contents/Executables/ictool"
icon_output="$(mktemp -d)"
"$icon_tool" apps/desktop/macos-icon.icon --export-image --output-file "$icon_output/macos.png" --platform macOS --rendition Default --width 1024 --height 1024 --scale 1
swift apps/desktop/scripts/buildMacosIcon.swift "$icon_output/macos.png" apps/desktop/src-tauri/icons/icon.icns
```

`icon-dev.icns` adds a `DEV` label to each size of `icon.icns`. Regenerate the dev icon after you update the release icon.

```bash
swift apps/desktop/scripts/buildMacosIcon.swift apps/desktop/src-tauri/icons/icon.icns apps/desktop/src-tauri/icons/icon-dev.icns --dev
```

Tauri uses `icon-dev.icns` for local runs and packages. The GitHub build uses `icon.icns`.
Both files are checked in, so builds do not need Icon Composer.
