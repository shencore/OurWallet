use std::path::PathBuf;
use std::process::Command;

use tauri::{AppHandle, Manager};

/// SQLite 数据库文件所在目录（与 tauri-plugin-sql 的 `sqlite:accounting.db`
/// 解析规则一致：app_config_dir）。
pub fn db_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法定位数据目录: {e}"))?;
    Ok(dir.join("accounting.db"))
}

/// 首次升级迁移：老版本 (pywebview 版) 的数据库放在
/// 各平台标准数据目录下的 shencore/OurWallet/accounting.db，
/// 若存在且新库尚未创建，则自动复制过来，用户无感升级。
fn migrate_legacy_db(app: &AppHandle) {
    let new_db = match db_file_path(app) {
        Ok(p) => p,
        Err(_) => return,
    };
    if new_db.exists() {
        return;
    }
    let legacy = app
        .path()
        .data_dir()
        .map(|d| d.join("shencore").join("OurWallet").join("accounting.db"))
        .ok();
    if let Some(old) = legacy {
        if old.exists() {
            if let Some(parent) = new_db.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            match std::fs::copy(&old, &new_db) {
                Ok(_) => {
                    println!("已从旧版本迁移数据库: {} -> {}", old.display(), new_db.display())
                }
                Err(e) => eprintln!("迁移旧数据库失败: {e}"),
            }
        }
    }
}

/// 返回数据库文件绝对路径（供前端显示/备份）。
#[tauri::command]
fn db_path(app: AppHandle) -> Result<String, String> {
    db_file_path(&app).map(|p| p.display().to_string())
}

/// 用系统文件管理器打开数据目录。
#[tauri::command]
fn open_data_folder(app: AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法定位数据目录: {e}"))?;
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(target_os = "windows")]
    let result = Command::new("explorer").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let result = Command::new("open").arg(&dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = Command::new("xdg-open").arg(&dir).spawn();
    result.map(|_| ()).map_err(|e| format!("打开文件夹失败: {e}"))
}

/// 前端诊断日志（构建期调试用）。
#[tauri::command]
fn debug_log(msg: String) {
    eprintln!("[frontend] {msg}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            // plugin-sql 把 `sqlite:accounting.db` 放在 app_config_dir，
            // 提前建好目录避免首启加载失败
            if let Ok(dir) = app.path().app_config_dir() {
                let _ = std::fs::create_dir_all(&dir);
            }
            migrate_legacy_db(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![db_path, open_data_folder, debug_log])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
