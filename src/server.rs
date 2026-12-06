//! เซิร์ฟเวอร์ในเครื่อง (127.0.0.1) ของ MyBrowser ทำ 2 หน้าที่:
//!   1. เสิร์ฟหน้า UI ของ MyBrowser
//!   2. เป็น proxy ให้เว็บที่ต้องการทดสอบ โดยแต่ละ origin ได้พอร์ตของตัวเอง
//!      เช่น http://localhost:3000 → http://127.0.0.1:54321
//!      - ลบ header ที่ห้ามฝังใน iframe (X-Frame-Options, CSP)
//!      - ฉีด bridge.js เข้าไปในหน้า HTML เพื่อดักจับ console / error / network
//!      - บันทึกทุก request แล้วส่งให้ UI ผ่าน Server-Sent Events

use std::{
    convert::Infallible,
    net::SocketAddr,
    sync::{Arc, RwLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::get,
};
use futures_util::Stream;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;
use tokio_stream::{StreamExt, wrappers::BroadcastStream};

// ---------- ไฟล์หน้าเว็บ (ฝังไว้ในตัวโปรแกรม) ----------
const INDEX_HTML: &str = include_str!("../web/index.html");
const STYLE_CSS: &str = include_str!("../web/style.css");
const APP_JS: &str = include_str!("../web/app.js");
const DEVICES_JS: &str = include_str!("../web/devices.js");
const BRIDGE_JS: &str = include_str!("../web/bridge.js");
const AUTOCLICK_JS: &str = include_str!("../web/autoclick.js");

const BRIDGE_PATH: &str = "/__mybrowser/bridge.js";
const MAX_BODY: usize = 200 * 1024 * 1024;

/// คำสั่งที่หน้า UI ส่งให้แอพ desktop (เปิด Inspector, ตั้งชื่อหน้าต่าง)
pub enum AppCmd {
    Inspector,
    Title(String),
}

pub type Hook = Arc<dyn Fn(AppCmd) + Send + Sync>;

struct Target {
    origin: String,
    port: u16,
}

pub struct AppState {
    client: reqwest::Client,
    /// รายการ origin ที่ถูก proxy อยู่ แต่ละตัวมีพอร์ตของตัวเอง
    targets: RwLock<Vec<Target>>,
    events: broadcast::Sender<String>,
    hook: Option<Hook>,
}

pub type Shared = Arc<AppState>;

fn proxy_base(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

/// คืน (id, port) ของ origin — ถ้ายังไม่มีจะเปิดพอร์ตใหม่สำหรับ origin นี้
fn target_for(state: &Shared, origin: &str) -> std::io::Result<(usize, u16)> {
    if let Some(i) = state.targets.read().unwrap().iter().position(|t| t.origin == origin) {
        return Ok((i, state.targets.read().unwrap()[i].port));
    }
    let mut t = state.targets.write().unwrap();
    if let Some(i) = t.iter().position(|t| t.origin == origin) {
        return Ok((i, t[i].port));
    }
    let std_listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    std_listener.set_nonblocking(true)?;
    let port = std_listener.local_addr()?.port();
    let listener = tokio::net::TcpListener::from_std(std_listener)?;
    let id = t.len();
    t.push(Target { origin: origin.to_string(), port });

    let st = state.clone();
    let origin = origin.to_string();
    let app = Router::new().fallback(move |req: Request| {
        let st = st.clone();
        let origin = origin.clone();
        async move { proxy(st, id, port, origin, req).await }
    });
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    Ok((id, port))
}

/// แปลง URL จริง → URL ที่ผ่าน proxy
fn to_proxied(state: &Shared, url: &reqwest::Url) -> Option<String> {
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let origin = url.origin().ascii_serialization();
    let (_, port) = target_for(state, &origin).ok()?;
    let mut out = proxy_base(port);
    out.push_str(url.path());
    if let Some(q) = url.query() {
        out.push('?');
        out.push_str(q);
    }
    if let Some(f) = url.fragment() {
        out.push('#');
        out.push_str(f);
    }
    Some(out)
}

/// เริ่มเซิร์ฟเวอร์ คืน URL ของหน้า UI
/// `port` = 0 ให้ระบบเลือกพอร์ตว่างให้
pub async fn start(port: u16, hook: Option<Hook>) -> std::io::Result<String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none()) // ให้ browser จัดการ redirect เอง
        .danger_accept_invalid_certs(true) // ใช้ทดสอบ https ในเครื่องที่ใช้ cert self-signed
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(std::io::Error::other)?;

    let (events, _) = broadcast::channel(1024);
    let state: Shared = Arc::new(AppState {
        client,
        targets: RwLock::new(Vec::new()),
        events,
        hook,
    });

    let app = Router::new()
        .route("/", get(|| async { asset(INDEX_HTML, "text/html; charset=utf-8") }))
        .route("/style.css", get(|| async { asset(STYLE_CSS, "text/css; charset=utf-8") }))
        .route("/app.js", get(|| async { asset(APP_JS, "text/javascript; charset=utf-8") }))
        .route("/devices.js", get(|| async { asset(DEVICES_JS, "text/javascript; charset=utf-8") }))
        .route("/autoclick.js", get(|| async { asset(AUTOCLICK_JS, "text/javascript; charset=utf-8") }))
        .route("/bridge.js", get(|| async { asset(BRIDGE_JS, "text/javascript; charset=utf-8") }))
        .route("/api/info", get(api_info))
        .route("/api/target", get(api_target))
        .route("/api/targets", get(api_targets))
        .route("/api/events", get(api_events))
        .route("/api/inspector", get(api_inspector))
        .route("/api/title", get(api_title))
        .with_state(state.clone());

    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port))).await?;
    let port = listener.local_addr()?.port();
    // เบราว์เซอร์บางตัวลอง localhost ที่ ::1 ก่อน จึงฟัง IPv6 ด้วยถ้าทำได้
    if let Ok(v6) = tokio::net::TcpListener::bind(SocketAddr::from(([0u16, 0, 0, 0, 0, 0, 0, 1], port))).await {
        let app6 = app.clone();
        tokio::spawn(async move {
            let _ = axum::serve(v6, app6).await;
        });
    }
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    Ok(format!("http://127.0.0.1:{port}/"))
}

fn asset(body: &'static str, ctype: &'static str) -> Response {
    ([(header::CONTENT_TYPE, ctype), (header::CACHE_CONTROL, "no-cache")], body).into_response()
}

// ---------- API ----------

#[derive(Deserialize)]
struct TargetQuery {
    url: String,
}

#[derive(Serialize)]
struct TargetReply {
    url: String,
    proxied: String,
    origin: String,
}

/// GET /api/target?url=https://example.com/page → URL ที่ใช้เปิดผ่าน proxy
async fn api_target(State(state): State<Shared>, Query(q): Query<TargetQuery>) -> Response {
    let url = match reqwest::Url::parse(q.url.trim()) {
        Ok(u) => u,
        Err(e) => return (StatusCode::BAD_REQUEST, format!("URL ไม่ถูกต้อง: {e}")).into_response(),
    };
    match to_proxied(&state, &url) {
        Some(proxied) => Json(TargetReply {
            url: url.to_string(),
            proxied,
            origin: url.origin().ascii_serialization(),
        })
        .into_response(),
        None => (StatusCode::BAD_REQUEST, "รองรับเฉพาะ http และ https").into_response(),
    }
}

/// GET /api/targets → { "http://127.0.0.1:54321": "https://example.com", ... }
async fn api_targets(State(state): State<Shared>) -> Json<serde_json::Value> {
    let t = state.targets.read().unwrap();
    let map: serde_json::Map<_, _> = t
        .iter()
        .map(|t| (proxy_base(t.port), serde_json::Value::String(t.origin.clone())))
        .collect();
    Json(serde_json::Value::Object(map))
}

/// GET /api/info → แอพ desktop หรือเปิดผ่านเบราว์เซอร์
async fn api_info(State(state): State<Shared>) -> Json<serde_json::Value> {
    Json(serde_json::json!({ "desktop": state.hook.is_some(), "version": env!("CARGO_PKG_VERSION") }))
}

/// GET /api/inspector → เปิด Web Inspector ของหน้าต่างแอพ
async fn api_inspector(State(state): State<Shared>) -> StatusCode {
    match &state.hook {
        Some(h) => {
            h(AppCmd::Inspector);
            StatusCode::NO_CONTENT
        }
        None => StatusCode::NOT_IMPLEMENTED,
    }
}

#[derive(Deserialize)]
struct TitleQuery {
    t: String,
}

/// GET /api/title?t=... → ตั้งชื่อหน้าต่างแอพ
async fn api_title(State(state): State<Shared>, Query(q): Query<TitleQuery>) -> StatusCode {
    if let Some(h) = &state.hook {
        h(AppCmd::Title(q.t));
    }
    StatusCode::NO_CONTENT
}

/// GET /api/events → stream ของ network log (Server-Sent Events)
async fn api_events(State(state): State<Shared>) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = state.events.subscribe();
    let stream = BroadcastStream::new(rx).filter_map(|m| m.ok().map(|s| Ok(Event::default().data(s))));
    Sse::new(stream).keep_alive(KeepAlive::default())
}

// ---------- Proxy ----------

#[derive(Serialize)]
struct NetEvent<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    target: String,
    method: &'a str,
    url: &'a str,
    status: u16,
    ms: u128,
    size: usize,
    ctype: &'a str,
    error: Option<String>,
    time: u128,
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

const HOP_HEADERS: &[&str] = &[
    "connection",
    "keep-alive",
    "proxy-connection",
    "transfer-encoding",
    "te",
    "trailer",
    "upgrade",
    "content-length",
    "content-encoding",
];

const STRIP_RESPONSE: &[&str] = &[
    "x-frame-options",
    "content-security-policy",
    "content-security-policy-report-only",
    "strict-transport-security",
    "cross-origin-opener-policy",
    "cross-origin-embedder-policy",
    "alt-svc",
];

async fn proxy(state: Shared, id: usize, port: u16, origin: String, req: Request) -> Response {
    let path_q = req.uri().path_and_query().map(|p| p.as_str().to_string()).unwrap_or_else(|| "/".into());

    if req.uri().path() == BRIDGE_PATH {
        return asset(BRIDGE_JS, "text/javascript; charset=utf-8");
    }

    let base = proxy_base(port);
    let target_url = format!("{origin}{path_q}");
    let method = req.method().clone();

    // ---- request headers ----
    let mut headers = HeaderMap::new();
    for (k, v) in req.headers() {
        let name = k.as_str();
        if name == "host" || name == "accept-encoding" || HOP_HEADERS.contains(&name) {
            continue;
        }
        if name == "origin" || name == "referer" {
            // แปลงที่อยู่ proxy กลับเป็นที่อยู่จริง
            if let Ok(s) = v.to_str() {
                let fixed = rewrite_proxy_urls(&state, s);
                if let Ok(hv) = HeaderValue::from_str(&fixed) {
                    headers.insert(k.clone(), hv);
                }
            }
            continue;
        }
        headers.append(k.clone(), v.clone());
    }

    let body = match axum::body::to_bytes(req.into_body(), MAX_BODY).await {
        Ok(b) => b,
        Err(e) => return (StatusCode::PAYLOAD_TOO_LARGE, format!("MyBrowser: อ่าน request body ไม่ได้: {e}")).into_response(),
    };

    let start = Instant::now();
    let result = state
        .client
        .request(method.clone(), &target_url)
        .headers(headers)
        .body(body)
        .send()
        .await;

    let resp = match result {
        Ok(r) => r,
        Err(e) => {
            let msg = describe_error(&e);
            emit(&state, NetEvent {
                kind: "net",
                target: id.to_string(),
                method: method.as_str(),
                url: &target_url,
                status: 0,
                ms: start.elapsed().as_millis(),
                size: 0,
                ctype: "",
                error: Some(msg.clone()),
                time: now_ms(),
            });
            return error_page(&target_url, &msg);
        }
    };

    let status = resp.status();
    let mut out_headers = HeaderMap::new();
    for (k, v) in resp.headers() {
        let name = k.as_str();
        if HOP_HEADERS.contains(&name) || STRIP_RESPONSE.contains(&name) {
            continue;
        }
        match name {
            "location" => {
                if let Some(new) = v.to_str().ok().and_then(|loc| rewrite_location(&state, &target_url, loc)) {
                    if let Ok(hv) = HeaderValue::from_str(&new) {
                        out_headers.append(k.clone(), hv);
                        continue;
                    }
                }
                out_headers.append(k.clone(), v.clone());
            }
            "set-cookie" => {
                let fixed = fix_cookie(v.to_str().unwrap_or(""));
                if let Ok(hv) = HeaderValue::from_str(&fixed) {
                    out_headers.append(k.clone(), hv);
                }
            }
            _ => {
                out_headers.append(k.clone(), v.clone());
            }
        }
    }

    let ctype = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let bytes = match resp.bytes().await {
        Ok(b) => b,
        Err(e) => return error_page(&target_url, &describe_error(&e)),
    };

    let bytes = if ctype.to_ascii_lowercase().starts_with("text/html") {
        inject_bridge(&bytes, &base)
    } else {
        bytes
    };

    emit(&state, NetEvent {
        kind: "net",
        target: id.to_string(),
        method: method.as_str(),
        url: &target_url,
        status: status.as_u16(),
        ms: start.elapsed().as_millis(),
        size: bytes.len(),
        ctype: &ctype,
        error: None,
        time: now_ms(),
    });

    let mut response = Response::new(Body::from(bytes));
    *response.status_mut() = status;
    *response.headers_mut() = out_headers;
    response
        .headers_mut()
        .insert(HeaderName::from_static("x-mybrowser-target"), HeaderValue::from_str(&origin).unwrap_or(HeaderValue::from_static("?")));
    response
}

fn emit(state: &AppState, ev: NetEvent) {
    if let Ok(s) = serde_json::to_string(&ev) {
        let _ = state.events.send(s);
    }
}

fn describe_error(e: &reqwest::Error) -> String {
    use std::error::Error;
    let mut msg = e.to_string();
    let mut src = e.source();
    while let Some(s) = src {
        msg.push_str(": ");
        msg.push_str(&s.to_string());
        src = s.source();
    }
    msg
}

/// แทนที่ที่อยู่ proxy (http://127.0.0.1:PORT) ด้วย origin จริง
fn rewrite_proxy_urls(state: &AppState, s: &str) -> String {
    for t in state.targets.read().unwrap().iter() {
        let base = proxy_base(t.port);
        if let Some(rest) = s.strip_prefix(&base) {
            if rest.is_empty() || rest.starts_with('/') {
                return format!("{}{rest}", t.origin);
            }
        }
    }
    s.to_string()
}

/// แปลง Location ของ redirect ให้ยังอยู่ใน proxy (รวมถึง redirect ข้าม origin)
fn rewrite_location(state: &Shared, current: &str, loc: &str) -> Option<String> {
    let base = reqwest::Url::parse(current).ok()?;
    let abs = base.join(loc).ok()?;
    to_proxied(state, &abs)
}

/// เอา Domain= ออกจาก cookie เพื่อให้ใช้ได้กับโดเมนของ proxy
fn fix_cookie(c: &str) -> String {
    c.split(';')
        .filter(|part| !part.trim().to_ascii_lowercase().starts_with("domain="))
        .collect::<Vec<_>>()
        .join(";")
}

/// ฉีด <script src="/__mybrowser/bridge.js"> เข้าไปต้น <head> (ทำงานระดับ byte จึงไม่กระทบ charset)
fn inject_bridge(html: &Bytes, base: &str) -> Bytes {
    let tag = format!("<script src=\"{BRIDGE_PATH}\" data-proxy=\"{base}\"></script>");
    let lower: Vec<u8> = html.iter().take(64 * 1024).map(|b| b.to_ascii_lowercase()).collect();
    let pos = find_tag_end(&lower, b"<head").or_else(|| find_tag_end(&lower, b"<html")).unwrap_or_else(|| {
        // ไม่มี <head>/<html> → ใส่หลัง <!doctype ...> ถ้ามี
        find_tag_end(&lower, b"<!doctype").unwrap_or(0)
    });
    let mut out = Vec::with_capacity(html.len() + tag.len());
    out.extend_from_slice(&html[..pos]);
    out.extend_from_slice(tag.as_bytes());
    out.extend_from_slice(&html[pos..]);
    Bytes::from(out)
}

/// หาตำแหน่งหลัง '>' ของแท็กที่ขึ้นต้นด้วย `open` เช่น "<head" (ต้องไม่ใช่ "<header")
fn find_tag_end(hay: &[u8], open: &[u8]) -> Option<usize> {
    let mut from = 0;
    while let Some(i) = hay[from..].windows(open.len()).position(|w| w == open) {
        let start = from + i;
        let after = start + open.len();
        match hay.get(after) {
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r') | Some(b'/') => {
                return hay[after..].iter().position(|&b| b == b'>').map(|p| after + p + 1);
            }
            None => return None,
            _ => from = after,
        }
    }
    None
}

fn error_page(url: &str, msg: &str) -> Response {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let html = format!(
        "<!doctype html><meta charset=utf-8><title>โหลดไม่สำเร็จ</title>\
         <body style=\"font-family:system-ui,sans-serif;padding:32px;color:#333\">\
         <h2>⚠️ เปิดหน้านี้ไม่ได้</h2><p><code>{}</code></p>\
         <pre style=\"white-space:pre-wrap;background:#f4f4f4;padding:12px;border-radius:6px\">{}</pre>\
         <p>ตรวจสอบว่าเซิร์ฟเวอร์ของโปรแกรมที่ทดสอบกำลังทำงานอยู่ และ URL ถูกต้อง</p></body>",
        esc(url),
        esc(msg)
    );
    let mut r = (StatusCode::BAD_GATEWAY, html).into_response();
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn injects_after_head() {
        let out = inject_bridge(&Bytes::from_static(b"<!DOCTYPE html><html><HEAD lang=x><title>a</title></head></html>"), "b");
        let s = String::from_utf8(out.to_vec()).unwrap();
        assert!(s.starts_with("<!DOCTYPE html><html><HEAD lang=x><script src=\"/__mybrowser/bridge.js\""));
    }

    #[test]
    fn header_tag_is_not_head() {
        let out = inject_bridge(&Bytes::from_static(b"<html><header>x</header></html>"), "b");
        let s = String::from_utf8(out.to_vec()).unwrap();
        assert!(s.starts_with("<html><script"));
    }

    #[test]
    fn no_html_tag() {
        let out = inject_bridge(&Bytes::from_static(b"<p>hi</p>"), "b");
        assert!(String::from_utf8(out.to_vec()).unwrap().starts_with("<script"));
    }

    #[test]
    fn cookie_domain_removed() {
        assert_eq!(fix_cookie("a=1; Domain=.example.com; Path=/"), "a=1; Path=/");
    }
}
