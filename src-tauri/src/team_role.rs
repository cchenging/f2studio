//! NF-13 团队角色视图（PRD 7.4，最小可用版）。
//!
//! 按角色（导演 / 编剧 / 后期）过滤界面元素：只显示该角色关心的步骤。
//! - 纯本地偏好设置：落 `prefs/team_role.json`（与出图配方等本地清单同处数据目录）；
//! - 不调外部模型、不新增依赖、不新增账号体系（没有登录 / 权限校验，纯 UI 视图过滤）；
//! - 角色 → 可见工作区 / 可见流程标签是**固定词表**，存在本文件里，前端只读结果不自行判断。

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const FORMAT: &str = "f2studio.team_role";
pub const VERSION: u32 = 1;
pub const FILE_NAME: &str = "team_role.json";
pub const MAX_FILE_BYTES: usize = 64 * 1024;

/// 角色词表：(key, 中文名, 说明)
pub const ROLES: [(&str, &str, &str); 2] = [
    ("director", "导演", "关注全流程：从设定到成片的每一步都看"),
    ("writer", "编剧", "只关注项目设定与剧本创作两步"),
];

fn text(v: &Value, k: &str) -> String {
    v.get(k)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 角色偏好目录（数据目录下的 prefs/）。
pub fn prefs_dir() -> PathBuf {
    let root = crate::storage::current_root();
    if root.as_os_str().is_empty() {
        return PathBuf::from("temp");
    }
    root.join("prefs")
}

fn prefs_path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// 角色 key 归一化：未知 / 空 → "director"（默认全流程，不把用户挡在门外）。
pub fn norm_role(raw: &str) -> String {
    let k = raw.trim();
    if ROLES.iter().any(|(r, _, _)| *r == k) {
        k.to_string()
    } else {
        "director".to_string()
    }
}

/// 纯函数：角色 → 可见工作区（空数组 = 不过滤；前端据此隐藏侧栏 / 流程条入口）。
/// 导演：全流程；编剧：只留写作（项目设定 / 剧本创作）。
pub fn visible_workspaces(role: &str) -> Vec<&'static str> {
    match norm_role(role).as_str() {
        "writer" => vec!["writing"],
        // director：空 = 不过滤
        _ => Vec::new(),
    }
}

/// 纯函数：角色 → 可见流程标签（对应 FlowTabs 的 key）。
/// 导演：全部 5 个；编剧：只留 config + script（项目设定 / 剧本创作）。
pub fn visible_flow_tabs(role: &str) -> Vec<&'static str> {
    match norm_role(role).as_str() {
        "writer" => vec!["config", "script"],
        _ => vec!["config", "script", "assets", "storyboard", "final"],
    }
}

/// 纯函数：角色说明（给设置页展示）。
pub fn role_desc(role: &str) -> &'static str {
    let k = norm_role(role);
    ROLES
        .iter()
        .find(|(r, _, _)| *r == k)
        .map(|(_, _, d)| *d)
        .unwrap_or("关注全流程：从设定到成片的每一步都看")
}

/// 默认偏好：导演（全流程，等同于不过滤）。`pref_of_role` 即默认构造入口。
#[allow(dead_code)]
pub fn default_pref() -> Value {
    json!({
        "format": FORMAT,
        "version": VERSION,
        "role": "director",
        "visible_workspaces": visible_workspaces("director"),
        "visible_flow_tabs": visible_flow_tabs("director"),
        "updated_at": "",
    })
}

/// 读本地偏好（不存在 / 坏 JSON → 默认导演）。
pub fn read_pref(dir: &Path) -> Value {
    let raw = std::fs::read_to_string(prefs_path(dir)).unwrap_or_default();
    let v: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
    let role = norm_role(&text(&v, "role"));
    json!({
        "format": FORMAT,
        "version": VERSION,
        "role": role,
        "visible_workspaces": visible_workspaces(&role),
        "visible_flow_tabs": visible_flow_tabs(&role),
        "updated_at": text(&v, "updated_at"),
    })
}

/// 写本地偏好（原子写：tmp → rename）。
pub fn write_pref(dir: &Path, pref: &Value) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("创建角色偏好目录失败: {e}"))?;
    let body = serde_json::to_string_pretty(pref).map_err(|e| format!("序列化失败: {e}"))?;
    if body.len() > MAX_FILE_BYTES {
        return Err(format!("角色偏好超过 {MAX_FILE_BYTES} 字节上限，已拒绝写入"));
    }
    let path = prefs_path(dir);
    let tmp = dir.join("team_role.json.tmp");
    std::fs::write(&tmp, &body).map_err(|e| format!("写临时文件失败: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("落盘失败: {e}"))?;
    Ok(path)
}

/// 纯函数：把角色写成一份偏好记录（当前时间由调用方给，便于测试确定性）。
pub fn pref_of_role(role: &str, now: &str) -> Value {
    let r = norm_role(role);
    json!({
        "format": FORMAT,
        "version": VERSION,
        "role": r,
        "visible_workspaces": visible_workspaces(&r),
        "visible_flow_tabs": visible_flow_tabs(&r),
        "updated_at": now,
    })
}

/// 命令：读角色偏好（只读）。
#[tauri::command(rename_all = "snake_case")]
pub fn team_role_get() -> Result<Value, String> {
    let dir = prefs_dir();
    let pref = read_pref(&dir);
    Ok(json!({
        "ok": true,
        "pref": pref,
        "roles": roles_json(),
        "path": prefs_path(&dir).to_string_lossy(),
    }))
}

/// 命令：设置角色（写本地偏好，返回归一化后的偏好）。
#[tauri::command(rename_all = "snake_case")]
pub fn team_role_set(role: String) -> Result<Value, String> {
    let r = norm_role(&role);
    let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
    let pref = pref_of_role(&r, &now);
    let dir = prefs_dir();
    write_pref(&dir, &pref)?;
    Ok(json!({
        "ok": true,
        "pref": pref,
        "roles": roles_json(),
        "path": prefs_path(&dir).to_string_lossy(),
    }))
}

fn roles_json() -> Value {
    Value::Array(
        ROLES
            .iter()
            .map(|(k, label, desc)| json!({ "key": k, "label": label, "desc": desc }))
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static SEQ: AtomicUsize = AtomicUsize::new(0);

    fn tmp_dir(tag: &str) -> PathBuf {
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        let d = std::env::temp_dir().join(format!("f2_nf13_{tag}_{n}"));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn norm_role_falls_back_to_director() {
        assert_eq!(norm_role("writer"), "writer");
        assert_eq!(norm_role("director"), "director");
        assert_eq!(norm_role(""), "director");
        assert_eq!(norm_role("nobody"), "director", "未知角色回落导演（不过滤，不挡用户）");
        assert_eq!(norm_role("  writer  "), "writer");
    }

    #[test]
    fn writer_only_sees_writing_steps() {
        assert_eq!(visible_workspaces("writer"), vec!["writing"]);
        assert_eq!(visible_flow_tabs("writer"), vec!["config", "script"]);
        // 导演：工作区不过滤（空数组），流程标签全 5 个
        assert!(visible_workspaces("director").is_empty());
        assert_eq!(visible_flow_tabs("director").len(), 5);
        assert!(visible_flow_tabs("director").contains(&"final"));
    }

    #[test]
    fn pref_of_role_is_normalized_snapshot() {
        let p = pref_of_role("nobody", "2026-12-26T00:00:00");
        assert_eq!(p["role"], "director");
        assert_eq!(p["format"], FORMAT);
        assert_eq!(p["version"], VERSION);
        assert!(p["visible_workspaces"].as_array().unwrap().is_empty());
        let w = pref_of_role("writer", "2026-12-26T00:00:00");
        assert_eq!(w["role"], "writer");
        assert_eq!(w["visible_flow_tabs"], json!(["config", "script"]));
        assert_eq!(w["updated_at"], "2026-12-26T00:00:00");
    }

    #[test]
    fn read_pref_defaults_when_missing_or_corrupt() {
        let d = tmp_dir("read");
        assert_eq!(read_pref(&d)["role"], "director", "没有文件 → 默认导演");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(prefs_path(&d), "{ not json").unwrap();
        assert_eq!(read_pref(&d)["role"], "director", "坏 JSON → 回落默认");
        // 文件里被人手改成未知角色也归一
        std::fs::write(prefs_path(&d), r#"{"role":"alien"}"#).unwrap();
        assert_eq!(read_pref(&d)["role"], "director");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn write_then_read_roundtrip() {
        let d = tmp_dir("rt");
        let pref = pref_of_role("writer", "2026-12-26T10:00:00");
        let path = write_pref(&d, &pref).unwrap();
        assert!(path.exists());
        let back = read_pref(&d);
        assert_eq!(back["role"], "writer");
        assert_eq!(back["visible_workspaces"], json!(["writing"]));
        assert_eq!(back["visible_flow_tabs"], json!(["config", "script"]));
        assert_eq!(back["updated_at"], "2026-12-26T10:00:00");
        // 覆盖回导演
        let _ = write_pref(&d, &pref_of_role("director", "2026-12-26T11:00:00")).unwrap();
        assert_eq!(read_pref(&d)["role"], "director");
        // 没有 .tmp 残留
        assert!(!d.join("team_role.json.tmp").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn roles_table_has_unique_keys_and_descriptions() {
        let mut keys: Vec<&str> = ROLES.iter().map(|(k, _, _)| *k).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), ROLES.len());
        for (k, label, desc) in ROLES {
            assert!(!label.is_empty(), "{k} 缺中文名");
            assert!(!desc.is_empty(), "{k} 缺说明");
            assert_eq!(role_desc(k), desc);
        }
    }
}
