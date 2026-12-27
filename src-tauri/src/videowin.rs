//! 独立视频播放窗口（2026-12-27）。
//!
//! 为什么要独立窗口：预览弹窗受 Modal 容器与 92vh 限制，审片想要大屏/第二屏时不够用；
//! WebView2 的 requestFullscreen 在 Tauri 桌面端也不可靠。这里开一个原生窗口，
//! 加载主应用并注入 `window.__F2_VIDEO`，前端入口检测到该标记后只渲染独立播放器。
//!
//! 同源限制：新窗口与主窗口同属 `tauri.localhost`，asset 协议作用域一致，
//! `assetUrl` 生成的 `http://asset.localhost/...` 直接可用。

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// 打开（或复用）一个独立视频播放窗口。
/// `src` 是前端拼好的可播放 URL（asset.localhost / 127.0.0.1 回环代理均可）。
#[tauri::command]
pub fn open_video_window(app: tauri::AppHandle, src: String, title: Option<String>) -> Result<(), String> {
    let src = src.trim().to_string();
    if src.is_empty() {
        return Err("视频地址为空".into());
    }
    // 只放行本应用能控制的源，防任意 URL 注入
    let ok = src.starts_with("http://asset.localhost/")
        || src.starts_with("http://127.0.0.1:")
        || src.starts_with("data:")
        || src.starts_with("blob:");
    if !ok {
        return Err(format!("不支持的视频地址来源：{src}"));
    }

    let label = "video-preview";
    let title_text = title.unwrap_or_else(|| "视频预览".into());
    // 已存在 → 聚焦并换源
    if let Some(w) = app.get_webview_window(label) {
        let js_src = serde_json::to_string(&src).unwrap_or_else(|_| "\"\"".to_string());
        let _ = w.eval(&format!("window.__f2SetVideo && window.__f2SetVideo({js_src})"));
        let _ = w.set_focus();
        return Ok(());
    }

    // 参数不走 URL（自定义协议对 query/hash 的解析在不同 Tauri 版本上不一致），
    // 用 initialization_script 在页面脚本执行前注入，前端入口按标记切到独立播放器。
    let init_js = format!(
        "window.__F2_VIDEO = {};",
        serde_json::json!({ "src": src, "title": title_text })
    );
    // Tauri v2 的命令跑在工作线程；Windows/WebView2 上建窗必须在主线程，
    // 否则窗口会创建出来但 webview 不初始化（白屏、AX 树里没有 document 节点）。
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let built = WebviewWindowBuilder::new(&handle, label, WebviewUrl::App("index.html".into()))
            .title(format!("{title_text} · F2Studio"))
            .initialization_script(&init_js)
            .inner_size(960.0, 620.0)
            .min_inner_size(480.0, 320.0)
            .resizable(true)
            .decorations(true)
            .center()
            .build();
        match built {
            Ok(w) => {
                let _ = w.set_focus();
                crate::storage::log_line("独立视频窗口已创建");
            }
            Err(e) => crate::storage::log_line(&format!("独立视频窗口创建失败：{e}")),
        }
    })
    .map_err(|e| format!("派发到主线程失败：{e}"))?;
    Ok(())
}
