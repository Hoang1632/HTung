// OWNED BY: @backend
// Async Forex Economic Calendar Fetcher with 60s In-Memory Cache & 10s Timeout

use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

const CALENDAR_URL: &str = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const CACHE_TTL: Duration = Duration::from_secs(60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

struct CachedCalendar {
    data: Value,
    fetched_at: Instant,
}

pub struct ForexCacheState {
    client: reqwest::Client,
    cache: RwLock<Option<CachedCalendar>>,
}

impl ForexCacheState {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent("HTUNG-Desktop/1.0 (Windows NT 10.0; Win64; x64)")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            cache: RwLock::new(None),
        }
    }

    pub async fn fetch_calendar(&self) -> Value {
        // Fast path: return cached data if still within 60s TTL
        {
            let guard = self.cache.read().await;
            if let Some(entry) = guard.as_ref() {
                if entry.fetched_at.elapsed() < CACHE_TTL {
                    return entry.data.clone();
                }
            }
        }

        // Network fetch
        match self
            .client
            .get(CALENDAR_URL)
            .header("Accept", "application/json")
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => match resp.json::<Value>().await {
                Ok(data) if data.is_array() => {
                    let mut guard = self.cache.write().await;
                    *guard = Some(CachedCalendar {
                        data: data.clone(),
                        fetched_at: Instant::now(),
                    });
                    data
                }
                Ok(_) => {
                    self.fallback_or_error("Unexpected calendar payload (expected array)")
                        .await
                }
                Err(e) => self.fallback_or_error(&format!("JSON parse error: {e}")).await,
            },
            Ok(resp) => {
                self.fallback_or_error(&format!("HTTP {}", resp.status()))
                    .await
            }
            Err(e) => {
                self.fallback_or_error(&format!("Network error: {e}"))
                    .await
            }
        }
    }

    async fn fallback_or_error(&self, err_msg: &str) -> Value {
        let guard = self.cache.read().await;
        if let Some(entry) = guard.as_ref() {
            return entry.data.clone();
        }
        json!({ "error": err_msg })
    }
}
