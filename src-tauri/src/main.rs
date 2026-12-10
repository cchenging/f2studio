#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod applog;
mod assets;
mod contract;
mod db;
mod dpapi;
mod fingerprint;
mod llm;
mod media;
mod media_lib;
mod prompt_build;
mod providers;
mod refimage;
mod shot_panel;
mod skills;
mod storage;
mod task;
mod voice;
mod wc;

use serde_json::{json, Value};
use tauri::{Manager, State};

pub struct DbPath(pub std::sync::Mutex<String>);

/// 退出落盘只做一次（ExitRequested 与 Exit 可能先后各触发一次）
static EXIT_FLUSHED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn cur_db_path(state: &State<'_, DbPath>) -> String {
    state.0.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn app_info(state: State<'_, DbPath>) -> Value {
    json!({
        "name": "F2Studio",
        "en_name": "frame flow",
        "short_name": "f2",
        "version": env!("CARGO_PKG_VERSION"),
        "runtime": format!("{} / tauri2", std::env::consts::OS),
        "db_path": cur_db_path(&state),
    })
}

#[tauri::command(rename_all = "snake_case")]
fn db_list(
    state: State<'_, db::Db>,
    table: String,
    parent_key: Option<String>,
    parent_id: Option<String>,
) -> Result<Vec<Value>, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    db::list(&conn, &table, parent_key.as_deref(), parent_id.as_deref())
}

#[tauri::command]
fn db_upsert(state: State<'_, db::Db>, table: String, record: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    db::upsert(&conn, &table, &record)
}

#[tauri::command]
fn db_delete(state: State<'_, db::Db>, table: String, id: String) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    db::delete(&conn, &table, &id)
}

#[tauri::command]
fn db_path(state: State<'_, DbPath>) -> String {
    cur_db_path(&state)
}

fn main() {
    applog::install_panic_hook();
    let app = tauri::Builder::default()
        // 系统文件选择框（音频素材导入、BGM 选文件）
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // 存储根目录：默认落在软件自身目录下的 data，可在设置页更改
            let db_file = storage::init(app.handle())?;
            storage::log_line(&format!("storage 初始化完成：db={}", db_file.display()));
            let conn = match db::open(&db_file) {
                Ok(c) => {
                    storage::log_line("数据库打开完成（含结构迁移）");
                    c
                }
                Err(e) => {
                    storage::log_line(&format!("数据库打开失败：{e}"));
                    return Err(e.into());
                }
            };
            app.manage(db::Db(std::sync::Mutex::new(conn)));
            app.manage(DbPath(std::sync::Mutex::new(db_file.to_string_lossy().to_string())));
            storage::log_line(&format!("数据库已打开：{}", db_file.display()));

            // 业务日志与数据同根：data/logs/f2studio.log
            match media::data_dir_pub(&app.handle().clone()) {
                Ok(root) => applog::init(root),
                Err(e) => storage::log_line(&format!("日志目录初始化失败：{e}")),
            }

            // 重启恢复：上次退出时还在 running 的任务没有结果，标成 action_required 让用户看见并可重试
            {
                let state: tauri::State<'_, db::Db> = app.state::<db::Db>();
                if let Err(e) = task::recover_stale(state.inner()) {
                    storage::log_line(&format!("任务恢复失败：{e}"));
                }
            }

            // 内置 ffmpeg：优先用随包分发的 resource_dir/bin/ffmpeg.exe，避免依赖系统 PATH。
            if let Ok(res_dir) = app.path().resource_dir() {
                let bundled = res_dir.join("bin").join("ffmpeg.exe");
                if bundled.exists() {
                    media::set_ffmpeg_path(bundled.to_string_lossy().to_string());
                }
                // 阶段技能包：优先打包目录 <resource_dir>/skills，缺失时回退源码目录
                skills::init(Some(res_dir.join("skills")));
            } else {
                skills::init(None);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            db_list,
            db_upsert,
            db_delete,
            db_path,
            storage::storage_info,
            storage::storage_pick_dir,
            storage::storage_open,
            storage::storage_set_root,
            storage::storage_reset_root,
            providers::providers_list,
            providers::provider_upsert,
            providers::provider_delete,
            providers::provider_test,
            providers::provider_models,
            providers::provider_probe,
            llm::llm_generate,
            llm::llm_dump_raw,
            skills::skill_list,
            skills::skill_preview,
            media::ffmpeg_probe,
            media::image_generate,
            media::asset_image_generate,
            media::asset_sheet_generate,
            media::video_generate,
            media::tts_generate,
            media::audio_cleanup_orphans,
            media::compose_render,
            task::task_list,
            assets::asset_list,
            assets::asset_photos,
            assets::asset_photo_adopt,
            assets::episode_asset_readiness,
            media::shot_assets_list,
            media::image_thumb,
            media::assets_dedup_refs,
            media::image_ref_probe,
            media_lib::media_import,
            media_lib::media_list,
            media_lib::media_update,
            media_lib::media_delete,
            voice::voice_profile_save,
            voice::voice_profile_list,
            voice::voice_resolve,
            voice::voice_preview,
            applog::app_log_append,
            applog::app_log_path,
            applog::app_log_tail,
            media::shot_asset_adopt,
            wc::wc_list,
            wc::wc_accept,
            wc::wc_reject,
            wc::wc_accept_all,
            wc::wc_record,
            task::task_cancel,
            task::task_retry,
            prompt_build::shot_prompt_build,
            prompt_build::shot_prompt_build_episode,
            shot_panel::shot_cast_panel,
            shot_panel::shot_reference_preview,
            shot_panel::episode_production_plan,
            shot_panel::shot_scene_bind,
            shot_panel::episode_staleness_report,
        ])
        .build(tauri::generate_context!())
        .expect("F2Studio 启动失败");

    // 退出前把 WAL 明确回写主库：正常关闭窗口后，数据必须能在 project.db 单文件里读到，
    // 而不是只躺在 project.db-wal 里等下一次"运气好"的回写。
    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
            // ExitRequested 与 Exit 可能先后各来一次，落盘只做一次，避免重复日志与重复 IO
            if EXIT_FLUSHED.swap(true, std::sync::atomic::Ordering::SeqCst) {
                return;
            }
            if let Some(state) = app_handle.try_state::<db::Db>() {
                match state.0.lock() {
                    Ok(conn) => db::flush_on_exit(&conn),
                    Err(e) => storage::log_line(&format!("退出前落盘跳过：数据库锁失败 {e}")),
                }
            }
        }
    });
}