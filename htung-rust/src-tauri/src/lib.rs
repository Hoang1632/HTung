// OWNED BY: @backend

pub mod commands;
pub mod forex;
pub mod memory;
pub mod storage;
pub mod webview_mgr;

use forex::ForexCacheState;
use memory::start_periodic_cleaner;
use std::sync::Arc;
use tauri::Manager;
use webview_mgr::WebviewManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Share the same local data directory as the main WebView2 so all child webviews
            // reuse one Chromium Browser/GPU process while persisting cookies.
            let local_data_dir = std::env::var("HTUNG_LOCAL_DATA_DIR")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(std::path::PathBuf::from)
                .unwrap_or_else(|| {
                    app.path()
                        .app_local_data_dir()
                        .or_else(|_| app.path().app_data_dir())
                        .unwrap_or_else(|_| std::env::temp_dir().join("htung-rust"))
                });

            let wv_mgr = Arc::new(WebviewManager::new(local_data_dir));
            app.manage(wv_mgr);
            app.manage(ForexCacheState::new());

            // Ensure the main WebView2 container has WS_CLIPSIBLINGS and stays at HWND_BOTTOM
            // so native child WebView2 windows always render cleanly on top without turning black.
            if let Some(main_wv) = app.get_webview("main") {
                webview_mgr::configure_main_webview_zorder(&main_wv);
            }

            start_periodic_cleaner(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::Destroyed = event {
                    if let Some(wv_mgr) = window.app_handle().try_state::<Arc<WebviewManager>>() {
                        wv_mgr.close_all(window.app_handle());
                    }
                    window.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_workspace,
            commands::save_workspace,
            commands::fetch_forex_calendar,
            commands::clean_memory,
            commands::open_external,
            commands::webview_spawn,
            commands::webview_set_bounds,
            commands::webview_navigate,
            commands::webview_action,
            commands::webview_freeze,
            commands::webview_unfreeze,
            commands::webview_close,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HTUNG Rust application");
}
