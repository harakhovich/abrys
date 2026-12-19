use std::collections::BTreeMap;

#[tauri::command]
pub async fn native_interface_icons(
    app: tauri::AppHandle,
) -> Result<BTreeMap<String, Vec<u8>>, String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let (sender, receiver) = std::sync::mpsc::channel();
            app.run_on_main_thread(move || {
                let result = objc2::rc::autoreleasepool(|_| macos_symbols());
                let _ = sender.send(result);
            })
            .map_err(|error| error.to_string())?;
            receiver.recv().map_err(|error| error.to_string())?
        })
        .await
        .map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(BTreeMap::new())
    }
}

#[cfg(target_os = "macos")]
fn macos_symbols() -> Result<BTreeMap<String, Vec<u8>>, String> {
    use objc2_app_kit::{
        NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSImageSymbolConfiguration,
    };
    use objc2_foundation::{NSDictionary, NSString};

    if !objc2::available!(macos = 11.0) {
        return Ok(BTreeMap::new());
    }

    let catalog: BTreeMap<String, serde_json::Value> =
        serde_json::from_str(include_str!("../../src/platform/iconCatalog.json"))
            .map_err(|error| error.to_string())?;
    // Rendering at 64 pt keeps small toolbar symbols sharp on Retina screens.
    let config = NSImageSymbolConfiguration::configurationWithPointSize_weight(64.0, 0.0);
    let mut icons = BTreeMap::new();
    for (name, entry) in catalog {
        let Some(symbol) = entry["mac"].as_str() else {
            continue;
        };
        let Some(image) = NSImage::imageWithSystemSymbolName_accessibilityDescription(
            &NSString::from_str(symbol),
            None,
        ) else {
            continue;
        };
        let Some(image) = image.imageWithSymbolConfiguration(&config) else {
            continue;
        };
        let Some(tiff) = image.TIFFRepresentation() else {
            continue;
        };
        let Some(bitmap) = NSBitmapImageRep::imageRepWithData(&tiff) else {
            continue;
        };
        // SAFETY: An empty dictionary is valid for PNG encoding and contains no
        // values whose Objective-C generic types would need validation.
        let Some(png) = (unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }) else {
            continue;
        };
        icons.insert(name, png.to_vec());
    }
    Ok(icons)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn installed_sf_symbols_render_as_png() {
        if !objc2::available!(macos = 11.0) {
            return;
        }
        let icons = objc2::rc::autoreleasepool(|_| super::macos_symbols()).unwrap();
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../src/platform/iconCatalog.json")).unwrap();
        for name in catalog.as_object().unwrap().keys() {
            let bytes = icons
                .get(name)
                .unwrap_or_else(|| panic!("SF Symbol missing: {name}"));
            assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
            assert!(bytes.len() > 100);
            let bitmap = objc2_app_kit::NSBitmapImageRep::imageRepWithData(
                &objc2_foundation::NSData::with_bytes(bytes),
            )
            .unwrap();
            assert!(bitmap.hasAlpha(), "SF mask must have transparency: {name}");
            assert!(bitmap.pixelsWide().max(bitmap.pixelsHigh()) >= 48);
            let mut visible = false;
            let mut transparent = false;
            for y in 0..bitmap.pixelsHigh() {
                for x in 0..bitmap.pixelsWide() {
                    let alpha = bitmap.colorAtX_y(x, y).unwrap().alphaComponent();
                    visible |= alpha > 0.5;
                    transparent |= alpha == 0.0;
                }
            }
            assert!(
                visible && transparent,
                "SF mask must contain a visible symbol: {name}"
            );
            if let Ok(directory) = std::env::var("ABRYS_ICON_PREVIEW_DIR") {
                std::fs::create_dir_all(&directory).unwrap();
                std::fs::write(
                    std::path::Path::new(&directory).join(format!("{name}.png")),
                    bytes,
                )
                .unwrap();
            }
        }
    }
}
