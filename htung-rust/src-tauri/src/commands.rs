// OWNED BY: @backend
// Tauri IPC Commands implementing .crewcode/collab/CONTRACT.md

use crate::forex::ForexCacheState;
use crate::memory::{run_clean_memory, CleanMemoryResult};
use crate::storage::{load_workspace_from_dir, log_crash, save_workspace_to_dir};
use crate::webview_mgr::WebviewManager;
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

#[derive(Serialize)]
pub struct OkResponse {
    pub ok: bool,
}

#[derive(Serialize)]
pub struct SpawnResponse {
    pub ok: bool,
    pub id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreezeResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_url: Option<String>,
}

#[derive(Serialize)]
pub struct UnfreezeResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[tauri::command]
pub fn load_workspace(app: AppHandle, account_id: Option<String>) -> Option<Value> {
    let dir = app.path().app_data_dir().ok()?;
    load_workspace_from_dir(&dir, account_id.as_deref())
}

#[tauri::command]
pub fn save_workspace(
    app: AppHandle,
    account_id: Option<String>,
    data: Value,
) -> Result<OkResponse, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir error: {e}"))?;
    if let Err(e) = save_workspace_to_dir(&dir, account_id.as_deref(), &data) {
        log_crash(&dir, "Database Save Error", &e);
        return Err(e);
    }
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub async fn fetch_forex_calendar(forex: State<'_, ForexCacheState>) -> Result<Value, String> {
    Ok(forex.fetch_calendar().await)
}

#[tauri::command]
pub fn clean_memory(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
) -> CleanMemoryResult {
    run_clean_memory(&app, &wv_mgr)
}

#[tauri::command]
pub fn open_external(app: AppHandle, target_url: String) -> Result<OkResponse, String> {
    let trimmed = target_url.trim();
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Blocked non-HTTP external URL".to_string());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| format!("open_external failed: {e}"))?;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn webview_spawn(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    zoom_factor: Option<f64>,
) -> Result<SpawnResponse, String> {
    wv_mgr.spawn(&app, &id, &url, x, y, width, height, zoom_factor)?;
    Ok(SpawnResponse { ok: true, id })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn webview_set_bounds(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
    zoom_factor: Option<f64>,
) -> Result<OkResponse, String> {
    wv_mgr.set_bounds(&app, &id, x, y, width, height, visible, zoom_factor)?;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub fn webview_navigate(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    url: String,
) -> Result<OkResponse, String> {
    wv_mgr.navigate(&app, &id, &url)?;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub fn webview_action(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    action: String,
) -> Result<OkResponse, String> {
    wv_mgr.action(&app, &id, &action)?;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub fn webview_freeze(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
) -> Result<FreezeResponse, String> {
    let last_url = wv_mgr.freeze(&app, &id)?;
    Ok(FreezeResponse { ok: true, last_url })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn webview_unfreeze(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    zoom_factor: Option<f64>,
    fallback_url: Option<String>,
) -> Result<UnfreezeResponse, String> {
    let url = wv_mgr.unfreeze(
        &app,
        &id,
        x,
        y,
        width,
        height,
        zoom_factor,
        fallback_url.as_deref(),
    )?;
    Ok(UnfreezeResponse {
        ok: url.is_some(),
        url,
    })
}

#[tauri::command]
pub fn webview_close(
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
) -> Result<OkResponse, String> {
    wv_mgr.close(&app, &id)?;
    Ok(OkResponse { ok: true })
}
