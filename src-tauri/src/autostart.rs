#[cfg(windows)]
fn startup_entry(app: &tauri::AppHandle) -> Result<auto_launch::AutoLaunch, String> {
    let executable = std::env::current_exe().map_err(|_| "无法定位对话看板程序")?;
    let path = executable.to_str().ok_or("无法识别对话看板程序路径")?;
    // The Windows Run value is a command line. Quote portable paths containing spaces.
    let command = format!("\"{path}\"");
    Ok(auto_launch::AutoLaunch::new(&app.config().identifier, &command, &[] as &[&str]))
}

#[tauri::command]
pub(crate) fn get_autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(windows)]
    return startup_entry(&app)?.is_enabled().map_err(|_| "无法读取 Windows 启动项".into());
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("开机自启动仅在 Windows 上可用".into())
    }
}

#[tauri::command]
pub(crate) fn set_autostart_enabled(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        let entry = startup_entry(&app)?;
        if entry.is_enabled().map_err(|_| "无法读取 Windows 启动项")? != enabled {
            let result = if enabled { entry.enable() } else { entry.disable() };
            result.map_err(|_| "无法修改 Windows 启动项，请重试")?;
        }
        get_autostart_enabled(app)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, enabled);
        Err("开机自启动仅在 Windows 上可用".into())
    }
}
