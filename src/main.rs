// ซ่อนหน้าต่าง console บน Windows ใน release build
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! MyBrowser — แอพ desktop สำหรับทดสอบเว็บและโปรแกรม
//!
//!   mybrowser              เปิดแอพ desktop
//!   mybrowser --serve 8080 รันเฉพาะเซิร์ฟเวอร์ แล้วเปิดผ่านเบราว์เซอร์ที่ http://localhost:8080

mod server;

use std::sync::Arc;

use server::AppCmd;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// พอร์ตของหน้า UI ในแอพ desktop (ใช้พอร์ตเดิมทุกครั้งเพื่อให้จำการตั้งค่าได้)
const DESKTOP_PORT: u16 = 47800;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--serve") {
        let port = args.get(1).and_then(|p| p.parse().ok()).unwrap_or(8080);
        serve_only(port);
        return;
    }
    run_desktop();
}

fn serve_only(port: u16) {
    let rt = tokio::runtime::Runtime::new().expect("สร้าง runtime ไม่สำเร็จ");
    rt.block_on(async {
        let url = server::start(port, None)
            .await
            .unwrap_or_else(|e| panic!("เปิดพอร์ต {port} ไม่ได้: {e}"));
        println!("MyBrowser (โหมดเซิร์ฟเวอร์) พร้อมใช้งาน");
        println!("  เปิดในเบราว์เซอร์:  {}", url.replace("127.0.0.1", "localhost"));
        println!("  ปิดโปรแกรม: กด Ctrl+C");
        let _ = tokio::signal::ctrl_c().await;
    });
}

fn run_desktop() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let hook: server::Hook = Arc::new(move |cmd| {
                let handle = handle.clone();
                // คำสั่งเกี่ยวกับหน้าต่างต้องทำบน main thread
                let h2 = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    if let Some(w) = h2.get_webview_window("main") {
                        match cmd {
                            AppCmd::Inspector => w.open_devtools(),
                            AppCmd::Title(t) => {
                                let title = if t.is_empty() { "MyBrowser".to_string() } else { format!("{t} — MyBrowser") };
                                let _ = w.set_title(&title);
                            }
                        }
                    }
                });
            });

            let url = tauri::async_runtime::block_on(async {
                match server::start(DESKTOP_PORT, Some(hook.clone())).await {
                    Ok(u) => Ok(u),
                    // พอร์ตถูกใช้อยู่ (เช่นเปิดแอพซ้อน) → ให้ระบบเลือกพอร์ตว่าง
                    Err(_) => server::start(0, Some(hook)).await,
                }
            })?;

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("MyBrowser")
                .inner_size(1400.0, 900.0)
                .min_inner_size(800.0, 500.0)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("เปิดแอพ MyBrowser ไม่สำเร็จ");
}
