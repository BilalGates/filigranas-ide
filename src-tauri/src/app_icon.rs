/// Finder uses the bundled light ICNS. The running macOS Dock tile follows
/// the effective UI theme without changing the installed bundle or user files.
#[tauri::command]
pub async fn set_app_icon(app: tauri::AppHandle, dark: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        app.run_on_main_thread(move || {
            let result = apply(dark);
            let _ = sender.try_send(result);
        }).map_err(|error| error.to_string())?;
        receiver.recv().await.ok_or("No se pudo actualizar el icono del Dock")?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, dark);
        Ok(())
    }
}

#[cfg(target_os = "macos")]
fn apply(dark: bool) -> Result<(), String> {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let main = MainThreadMarker::new().ok_or("El icono requiere el hilo principal")?;
    let bytes: &[u8] = if dark {
        include_bytes!("../icons/icon-dark.png")
    } else {
        include_bytes!("../icons/icon.png")
    };
    let data = NSData::with_bytes(bytes);
    let image = NSImage::initWithData(NSImage::alloc(), &data)
        .ok_or("No se pudo cargar el icono de Filigranas")?;
    // SAFETY: the main-thread marker is checked above; NSApplication retains
    // this valid NSImage. No NSView drawing or user-provided data is involved.
    unsafe { NSApplication::sharedApplication(main).setApplicationIconImage(Some(&image)); }
    Ok(())
}
