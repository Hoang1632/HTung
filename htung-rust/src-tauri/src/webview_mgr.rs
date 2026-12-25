// OWNED BY: @backend
// Multi-WebView2 Lifecycle Manager & Smart RAM Hibernation (Tauri v2 Child Webviews)

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::webview::{PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

pub const CHROME_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
pub const FIREFOX_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0";

const MIN_ZOOM: f64 = 0.2;
const MAX_ZOOM: f64 = 5.0;
const ZOOM_EPSILON: f64 = 0.005;

#[derive(Debug, Clone)]
struct ManagedWebview {
    label: String,
    last_url: String,
    is_frozen: bool,
    zoom_factor: f64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebviewNavigatedEvent {
    pub id: String,
    pub url: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebviewLoadingEvent {
    pub id: String,
    pub is_loading: bool,
}

pub struct WebviewManager {
    entries: Mutex<HashMap<String, ManagedWebview>>,
    persist_dir: PathBuf,
}

/// On Windows, wry creates every WebView2 container HWND with `WS_CHILD | WS_CLIPCHILDREN`
/// without `WS_CLIPSIBLINGS`. When the full-window `"main"` WebView2 overlaps sibling child
/// WebView2s without `WS_CLIPSIBLINGS`, repainting `"main"` paints solid black right over the
/// child webviews. Adding `WS_CLIPSIBLINGS` to all WebView2 container HWNDs and placing
/// `"main"` at `HWND_BOTTOM` + visible child webviews at `HWND_TOP` fixes this permanently.
#[cfg(windows)]
fn apply_webview_hwnd_zorder(wv: &tauri::Webview, send_to_bottom: bool) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetParent, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_STYLE, HWND_BOTTOM,
        HWND_TOP, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_CLIPCHILDREN,
        WS_CLIPSIBLINGS,
    };

    let _ = wv.with_webview(move |platform_wv| unsafe {
        let controller = platform_wv.controller();
        let mut raw_hwnd = Default::default();
        if controller.ParentWindow(&mut raw_hwnd).is_ok() {
            let hwnd = raw_hwnd.0 as HWND;
            if !hwnd.is_null() {
                let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                if (style & (WS_CLIPSIBLINGS as isize)) == 0 {
                    SetWindowLongPtrW(hwnd, GWL_STYLE, style | (WS_CLIPSIBLINGS as isize));
                }

                // Ensure top-level parent window clips children so it never paints over child HWNDs
                let parent = GetParent(hwnd);
                if !parent.is_null() {
                    let pstyle = GetWindowLongPtrW(parent, GWL_STYLE);
                    if (pstyle & (WS_CLIPCHILDREN as isize)) == 0 {
                        SetWindowLongPtrW(parent, GWL_STYLE, pstyle | (WS_CLIPCHILDREN as isize));
                    }
                }

                let insert_after = if send_to_bottom { HWND_BOTTOM } else { HWND_TOP };
                let _ = SetWindowPos(
                    hwnd,
                    insert_after,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    });
}

#[cfg(not(windows))]
fn apply_webview_hwnd_zorder(_wv: &tauri::Webview, _send_to_bottom: bool) {}

pub fn configure_main_webview_zorder(main_wv: &tauri::Webview) {
    apply_webview_hwnd_zorder(main_wv, true);
}

impl WebviewManager {
    pub fn new(local_data_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&local_data_dir);
        Self {
            entries: Mutex::new(HashMap::new()),
            persist_dir: local_data_dir,
        }
    }

    pub fn persist_dir(&self) -> &Path {
        &self.persist_dir
    }

    fn label_for(id: &str) -> String {
        let safe: String = id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        format!("wv-{safe}")
    }

    /// [QA-04] Case-insensitive blocklist for rogue Web3/OAuth hidden widget redirects.
    pub fn is_blocked_url(url: &str) -> bool {
        let lower = url.to_ascii_lowercase();
        (lower.contains("auth.privy.io") && lower.contains("embedded-wallets"))
            || lower.contains("contacts.google.com/widget")
            || (lower.contains("accounts.google.com") && lower.contains("signin/rejected"))
    }

    /// [QA-01 & QA-04] Parse and validate URL: allow only http/https and reject blocked URLs.
    pub fn parse_safe_http_url(url: &str) -> Result<Url, String> {
        let trimmed = url.trim();
        if Self::is_blocked_url(trimmed) {
            return Err("Blocked unsafe widget/OAuth URL".to_string());
        }
        let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(format!("Blocked non-HTTP scheme: {}", parsed.scheme()));
        }
        if Self::is_blocked_url(parsed.as_str()) {
            return Err("Blocked unsafe widget/OAuth URL".to_string());
        }
        Ok(parsed)
    }

    /// [QA-04] Case-insensitive User-Agent selection for Google OAuth flows.
    pub fn pick_user_agent(url: &str) -> &'static str {
        let lower = url.to_ascii_lowercase();
        if lower.contains("accounts.google.com")
            || lower.contains("oauth2.googleapis.com")
            || lower.contains("coinglass.com/google_auth")
            || lower.contains("tradingview.com/accounts/google")
        {
            FIREFOX_USER_AGENT
        } else {
            CHROME_USER_AGENT
        }
    }

    /// [QA-07] Clamp zoom_factor to safe WebView2 range (0.2..=5.0), ignoring NaN/Inf/<=0.
    pub fn sanitize_zoom(zoom_factor: Option<f64>) -> Option<f64> {
        zoom_factor.and_then(|z| {
            if z.is_finite() && z > 0.0 {
                Some(z.clamp(MIN_ZOOM, MAX_ZOOM))
            } else {
                None
            }
        })
    }

    fn validate_bounds(x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
        if !(x.is_finite() && y.is_finite() && width.is_finite() && height.is_finite()) {
            return Err("Non-finite webview bounds".to_string());
        }
        Ok(())
    }

    /// [QA-02] Keep entries[id].last_url synchronized whenever on_navigation fires.
    pub fn record_navigated_url(&self, id: &str, url: &str) {
        if let Ok(mut map) = self.entries.lock() {
            if let Some(meta) = map.get_mut(id) {
                meta.last_url = url.to_string();
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn spawn(
        &self,
        app: &AppHandle,
        id: &str,
        url: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        zoom_factor: Option<f64>,
    ) -> Result<(), String> {
        Self::validate_bounds(x, y, width, height)?;
        let parsed = Self::parse_safe_http_url(url)?;
        let safe_zoom = Self::sanitize_zoom(zoom_factor);
        let label = Self::label_for(id);

        // [QA-02] Reuse existing child webview and navigate if target URL changed
        if let Some(existing) = app.get_webview(&label) {
            let needs_nav = match existing.url() {
                Ok(curr) => curr.as_str() != parsed.as_str(),
                Err(_) => true,
            };
            if needs_nav {
                let _ = existing.navigate(parsed.clone());
            }
            let _ = existing.set_position(LogicalPosition::new(x, y));
            let _ = existing.set_size(LogicalSize::new(width.max(1.0), height.max(1.0)));
            let _ = existing.show();
            apply_webview_hwnd_zorder(&existing, false);
            if let Some(main_wv) = app.get_webview("main") {
                apply_webview_hwnd_zorder(&main_wv, true);
            }
            if let Some(z) = safe_zoom {
                let _ = existing.set_zoom(z);
            }
            if let Ok(mut map) = self.entries.lock() {
                if let Some(meta) = map.get_mut(id) {
                    meta.is_frozen = false;
                    meta.last_url = parsed.to_string();
                    if let Some(z) = safe_zoom {
                        meta.zoom_factor = z;
                    }
                }
            }
            return Ok(());
        }

        let main_window = app
            .get_window("main")
            .ok_or_else(|| "Main window not found".to_string())?;

        let nav_app = app.clone();
        let nav_id = id.to_string();
        let load_app = app.clone();
        let load_id = id.to_string();
        let normalized_url = parsed.to_string();

        // Share the default local WebView2 environment with `"main"` (same persist_dir)
        // so Windows doesn't spawn a second 380MB Browser/GPU process.
        let builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(parsed))
            .user_agent(Self::pick_user_agent(&normalized_url))
            .on_navigation(move |target_url| {
                let s = target_url.as_str();
                if target_url.scheme() != "http" && target_url.scheme() != "https" {
                    // Allow internal WebView2 init / TradingView blob frames; block file:/javascript:/data:
                    return s == "about:blank" || target_url.scheme() == "blob";
                }
                if Self::is_blocked_url(s) {
                    return false;
                }
                if let Some(mgr) = nav_app.try_state::<Arc<WebviewManager>>() {
                    mgr.record_navigated_url(&nav_id, s);
                }
                let _ = nav_app.emit(
                    "webview:navigated",
                    WebviewNavigatedEvent {
                        id: nav_id.clone(),
                        url: s.to_string(),
                    },
                );
                true
            })
            .on_page_load(move |_wv, payload| {
                let is_loading = matches!(payload.event(), PageLoadEvent::Started);
                let _ = load_app.emit(
                    "webview:loading",
                    WebviewLoadingEvent {
                        id: load_id.clone(),
                        is_loading,
                    },
                );
            });

        let child = main_window
            .add_child(
                builder,
                LogicalPosition::new(x, y),
                LogicalSize::new(width.max(1.0), height.max(1.0)),
            )
            .map_err(|e| format!("add_child failed: {e}"))?;

        if let Some(main_wv) = app.get_webview("main") {
            apply_webview_hwnd_zorder(&main_wv, true);
        }
        apply_webview_hwnd_zorder(&child, false);

        let z = safe_zoom.unwrap_or(1.0);
        if (z - 1.0).abs() > ZOOM_EPSILON {
            let _ = child.set_zoom(z);
        }

        if let Ok(mut map) = self.entries.lock() {
            map.insert(
                id.to_string(),
                ManagedWebview {
                    label,
                    last_url: normalized_url,
                    is_frozen: false,
                    zoom_factor: z,
                },
            );
        }

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_bounds(
        &self,
        app: &AppHandle,
        id: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        visible: bool,
        zoom_factor: Option<f64>,
    ) -> Result<(), String> {
        Self::validate_bounds(x, y, width, height)?;
        let safe_zoom = Self::sanitize_zoom(zoom_factor);
        let label = Self::label_for(id);

        if let Some(wv) = app.get_webview(&label) {
            if visible && width > 2.0 && height > 2.0 {
                let _ = wv.set_position(LogicalPosition::new(x, y));
                let _ = wv.set_size(LogicalSize::new(width, height));
                let _ = wv.show();
                apply_webview_hwnd_zorder(&wv, false);

                // [QA-07 & QA-08] Only call set_zoom when delta > epsilon and persist meta.zoom_factor
                if let Some(z) = safe_zoom {
                    let should_update = if let Ok(mut map) = self.entries.lock() {
                        if let Some(meta) = map.get_mut(id) {
                            if (meta.zoom_factor - z).abs() > ZOOM_EPSILON {
                                meta.zoom_factor = z;
                                true
                            } else {
                                false
                            }
                        } else {
                            true
                        }
                    } else {
                        true
                    };
                    if should_update {
                        let _ = wv.set_zoom(z);
                    }
                }
            } else {
                let _ = wv.hide();
            }
        }
        Ok(())
    }

    pub fn navigate(&self, app: &AppHandle, id: &str, url: &str) -> Result<(), String> {
        let parsed = Self::parse_safe_http_url(url)?;
        let label = Self::label_for(id);
        if let Some(wv) = app.get_webview(&label) {
            wv.navigate(parsed.clone())
                .map_err(|e| format!("navigate failed: {e}"))?;
        }
        if let Ok(mut map) = self.entries.lock() {
            if let Some(meta) = map.get_mut(id) {
                meta.last_url = parsed.to_string();
            }
        }
        Ok(())
    }

    pub fn action(&self, app: &AppHandle, id: &str, action: &str) -> Result<(), String> {
        // [QA-09] Validate action BEFORE webview lookup so bogus actions always error
        let js = match action {
            "back" => "window.history.back()",
            "forward" => "window.history.forward()",
            "reload" => "window.location.reload()",
            "stop" => "window.stop()",
            _ => return Err(format!("Unsupported action: {action}")),
        };
        let label = Self::label_for(id);
        if let Some(wv) = app.get_webview(&label) {
            wv.eval(js).map_err(|e| format!("eval failed: {e}"))?;
        }
        Ok(())
    }

    /// Smart RAM Hibernation: destroys the native child WebView2 process while remembering its URL.
    pub fn freeze(&self, app: &AppHandle, id: &str) -> Result<Option<String>, String> {
        let label = Self::label_for(id);
        let mut last_url = None;

        if let Some(wv) = app.get_webview(&label) {
            if let Ok(curr) = wv.url() {
                last_url = Some(curr.to_string());
            }
            let _ = wv.close();
        }

        if let Ok(mut map) = self.entries.lock() {
            if let Some(meta) = map.get_mut(id) {
                meta.is_frozen = true;
                if let Some(ref u) = last_url {
                    meta.last_url = u.clone();
                } else {
                    last_url = Some(meta.last_url.clone());
                }
            }
        }

        Ok(last_url)
    }

    /// [QA-03] Unfreeze a hibernated webview. Supports optional `fallback_url` for cold-start frozen windows.
    #[allow(clippy::too_many_arguments)]
    pub fn unfreeze(
        &self,
        app: &AppHandle,
        id: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        zoom_factor: Option<f64>,
        fallback_url: Option<&str>,
    ) -> Result<Option<String>, String> {
        let target = {
            let map = self.entries.lock().map_err(|_| "lock poisoned")?;
            map.get(id).map(|m| (m.last_url.clone(), m.zoom_factor))
        };

        if let Some((url, saved_zoom)) = target {
            self.spawn(
                app,
                id,
                &url,
                x,
                y,
                width,
                height,
                zoom_factor.or(Some(saved_zoom)),
            )?;
            Ok(Some(url))
        } else if let Some(fb) = fallback_url {
            self.spawn(app, id, fb, x, y, width, height, zoom_factor)?;
            Ok(Some(fb.to_string()))
        } else {
            Ok(None)
        }
    }

    pub fn close(&self, app: &AppHandle, id: &str) -> Result<(), String> {
        let label = Self::label_for(id);
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.close();
        }
        if let Ok(mut map) = self.entries.lock() {
            map.remove(id);
        }
        Ok(())
    }

    /// Reap any webview marked frozen that might still linger in memory.
    pub fn reap_frozen_webviews(&self, app: &AppHandle) -> usize {
        let mut count = 0;
        let frozen_labels: Vec<String> = match self.entries.lock() {
            Ok(map) => map
                .values()
                .filter(|m| m.is_frozen)
                .map(|m| m.label.clone())
                .collect(),
            Err(_) => Vec::new(),
        };

        for label in frozen_labels {
            if let Some(wv) = app.get_webview(&label) {
                if wv.close().is_ok() {
                    count += 1;
                }
            }
        }
        count
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_non_http_and_case_insensitive_rogue_urls() {
        assert!(WebviewManager::parse_safe_http_url("file:///C:/Windows/win.ini").is_err());
        assert!(WebviewManager::parse_safe_http_url("javascript:alert(1)").is_err());
        assert!(WebviewManager::parse_safe_http_url("data:text/html,<h1>x</h1>").is_err());
        assert!(
            WebviewManager::parse_safe_http_url("https://AUTH.PRIVY.IO/embedded-wallets").is_err()
        );
        assert!(
            WebviewManager::parse_safe_http_url("https://CONTACTS.GOOGLE.COM/widget").is_err()
        );
        assert!(
            WebviewManager::parse_safe_http_url("https://vn.tradingview.com/chart/").is_ok()
        );
    }

    #[test]
    fn picks_user_agent_case_insensitively() {
        assert_eq!(
            WebviewManager::pick_user_agent("https://ACCOUNTS.GOOGLE.COM/o/oauth2"),
            FIREFOX_USER_AGENT
        );
        assert_eq!(
            WebviewManager::pick_user_agent("https://www.coinglass.com"),
            CHROME_USER_AGENT
        );
    }

    #[test]
    fn sanitizes_zoom_factor() {
        assert_eq!(WebviewManager::sanitize_zoom(Some(f64::NAN)), None);
        assert_eq!(WebviewManager::sanitize_zoom(Some(-1.0)), None);
        assert_eq!(WebviewManager::sanitize_zoom(Some(0.05)), Some(0.2));
        assert_eq!(WebviewManager::sanitize_zoom(Some(9.0)), Some(5.0));
        assert_eq!(WebviewManager::sanitize_zoom(Some(1.25)), Some(1.25));
    }
}
