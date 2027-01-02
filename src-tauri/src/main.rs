#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod applog;
mod assets;
mod contract;
mod crew;
// B2-08 成本护栏：报价 / 预算判定 / 累计统计（单价一律读 provider_config）
mod cost;
mod portable;
mod db;
// G-07 并发写保护：同一 project.db 只允许一个实例写，第二个实例强制只读
mod db_lock;
// G-16 诊断包：一键导出日志尾部 / 版本信息 / 脱敏通道清单 / 最近失败任务
mod diag;
// G-08 跨集批量下发：角色造型/小传/音色一次同步到所有集，带影响面预览与整体撤销
mod character_apply;
mod dpapi;
// G-05 过程产物导出：剧本 md / 分镜表 csv / 资产清单 csv
mod exportdoc;
// G-15 环境体检：ffmpeg/ffprobe、磁盘剩余空间、project.db 完整性
mod envcheck;
mod fingerprint;
mod health;
// G-18 图像编辑：框选局部重绘（蒙版/选区回贴）与参考图锁姿态的纯函数层
mod imgedit;
mod llm;
// G-17 角色 IP 级一致性：结构化造型（look）口径、必填闸门与唯一锚点来源
mod look;
mod media;
mod mediaproxy;
// G-19 视频参考本地素材：首/尾帧取材、时长自适应、本地帧入库与回环素材代理
mod videoframe;
// 2026-12-27 独立视频播放窗口（审片大屏 / 第二屏）
mod videowin;
// G-20 配音表达力：多角色对白分轨、情绪/语气参数能力探测与下发
mod voiceexpr;
// G-22 字幕逐句对轴：复用 G-20 时间码、人工微调起止、SRT/VTT 即时预览
mod subtitle_axis;
// G-21 时间轴编辑：拖拽重排、单镜时长、局部重渲
mod timeline;
// G-23 模板与预设包：项目模板 JSON 导出/导入
mod template_pack;
// G-28 自然语言单镜返工：一句话只重建该镜提示词
mod shot_rework;
// G-24 项目数据洞察：单集累计统计
mod insight;
// G-27 真·全自动档：零确认串跑后的集中待返工清单
mod auto_take;
// G-25 协作最小版：审片反馈清单导出与回填
mod review_feedback;
// G-26 审片清单外发：带镜头标记的审片清单（Markdown / HTML）
mod review_sheet;
// G-29 候选自动选优：确定性本地打分 + 推荐
mod candidate_rank;
// G-30 观众视角预演：纯本地启发式评估与改进建议
mod audience_preview;
mod cross_assets;
mod work_order;
mod consistency_board;
mod asset_usage;
mod project_archive;
mod failed_sample;
mod shot_template;
mod shot_recipe;
mod dialogue_tri_check;
mod rework_pack;
mod project_health;
mod compose_qa;
mod version_diff;
mod team_role;
mod starter_demo;
mod media_lib;
mod netfetch;
mod prompt_build;
mod redact;
mod providers;
mod smart_proxy;
mod projects;
mod refimage;
mod script_version;
mod shot_panel;
mod skills;
mod storage;
mod task;
mod voice;
mod wc;
// G-16 诊断包：最小 ZIP 封装（STORE，不新增依赖）
mod zipstore;

use serde_json::{json, Value};
use tauri::{Manager, State};

pub struct DbPath(pub std::sync::Mutex<String>);

/// 退出落盘只做一次（ExitRequested 与 Exit 可能先后各触发一次）
static EXIT_FLUSHED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn cur_db_path(state: &State<'_, DbPath>) -> String {
    state.0.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn app_info(state: State<'_, DbPath>, lock: State<'_, db_lock::InstanceLock>) -> Value {
    let mut v = json!({
        "name": "F2Studio",
        "en_name": "frame flow",
        "short_name": "f2",
        "version": env!("CARGO_PKG_VERSION"),
        "runtime": format!("{} / tauri2", std::env::consts::OS),
        "db_path": cur_db_path(&state),
    });
    if let Some(obj) = v.as_object_mut() {
        obj.extend(lock.info_json().as_object().cloned().unwrap_or_default());
    }
    v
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
fn db_upsert(
    state: State<'_, db::Db>,
    lock: State<'_, db_lock::InstanceLock>,
    table: String,
    record: Value,
) -> Result<Value, String> {
    if lock.is_readonly() {
        return Err(lock.hint());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    db::upsert(&conn, &table, &record)
}

#[tauri::command]
fn db_delete(
    state: State<'_, db::Db>,
    lock: State<'_, db_lock::InstanceLock>,
    table: String,
    id: String,
) -> Result<bool, String> {
    if lock.is_readonly() {
        return Err(lock.hint());
    }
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
            // 剧组编排状态（PRD §5.2）：进程内单例，持久化副本在 crew_messages
            app.manage(crew::init());
            // 存储根目录：默认落在软件自身目录下的 data，可在设置页更改
            let db_file = storage::init(app.handle())?;
            storage::log_line(&format!("storage 初始化完成：db={}", db_file.display()));
            // G-07 并发写保护：先抢工程独占锁，抢不到则以只读模式打开，杜绝双窗口互相覆盖
            let lock = db_lock::acquire(&db_file)?;
            let readonly = lock.is_readonly();
            if readonly {
                storage::log_line(&format!("只读模式启动：{}", lock.hint()));
            }
            let conn = if readonly {
                match db::open_readonly(&db_file) {
                    Ok(c) => {
                        storage::log_line("数据库只读打开完成（不执行任何迁移与写入）");
                        c
                    }
                    Err(e) => {
                        storage::log_line(&format!("数据库只读打开失败：{e}"));
                        return Err(e.into());
                    }
                }
            } else {
                match db::open(&db_file) {
                    Ok(c) => {
                        storage::log_line("数据库打开完成（含结构迁移）");
                        c
                    }
                    Err(e) => {
                        storage::log_line(&format!("数据库打开失败：{e}"));
                        return Err(e.into());
                    }
                }
            };
            app.manage(lock);
            app.manage(db::Db(std::sync::Mutex::new(conn)));
            app.manage(DbPath(std::sync::Mutex::new(db_file.to_string_lossy().to_string())));
            // 只读实例不执行任何启动期写恢复与后台写入巡检
            if !readonly {
                // G-06 启动恢复：从 crew_run 重建剧组运行态；中断中的 run 落终态，避免界面与库脱节
                {
                    let db_state: tauri::State<'_, db::Db> = app.state::<db::Db>();
                    let crew_state: tauri::State<'_, crew::CrewRuntime> = app.state::<crew::CrewRuntime>();
                    match crew::recover_from_db(db_state.inner(), crew_state.inner()) {
                        Ok(v) => storage::log_line(&format!("剧组运行态恢复：{v}")),
                        Err(e) => storage::log_line(&format!("剧组运行态恢复失败：{e}")),
                    }
                }
                // 任务事件广播：任务状态一变就推 job_event，前端各页收到后失效重取
                task::bind_app(app.handle().clone());
                // G-10 自动重试与退避：后台巡检到点的瞬时错误任务
                task::spawn_retry_sweeper(app.handle().clone());
            }
            storage::log_line(&format!("数据库已打开：{}", db_file.display()));

            // 业务日志与数据同根：data/logs/f2studio.log
            match media::data_dir_pub(&app.handle().clone()) {
                Ok(root) => applog::init(root),
                Err(e) => storage::log_line(&format!("日志目录初始化失败：{e}")),
            }

            // 重启恢复：上次退出时还在 running 的任务没有结果，标成 action_required 让用户看见并可重试
            if !readonly {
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
                // 用户安装技能：写用户数据目录，绝不碰只读内置资源；目录不存在也不阻断启动
                if let Ok(data_dir) = app.path().app_data_dir() {
                    skills::init_user(Some(data_dir.join("skills")));
                }
            } else {
                skills::init(None);
                if let Ok(data_dir) = app.path().app_data_dir() {
                    skills::init_user(Some(data_dir.join("skills")));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            netfetch::http_get_json,
            netfetch::http_get_text,
            mediaproxy::media_proxy_url,
            videowin::open_video_window,
            db_list,
            db_upsert,
            db_delete,
            db_path,
            script_version::script_version_save,
            script_version::script_version_list,
            script_version::script_version_restore,
            script_version::script_version_delete,
            script_version::script_version_clear,
            storage::project_backup,
            storage::glossary_get,
            storage::glossary_set,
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
            providers::provider_logo_fetch,
            providers::provider_logo_get,
            providers::provider_logo_reset,
            smart_proxy::smart_proxy_status,
            smart_proxy::smart_proxy_set,
            // B2-08 成本护栏（后端）：报价、累计统计、单集预算、单价基准落库
            cost::cost_quote,
            cost::cost_episode_summary,
            cost::cost_project_summary,
            cost::cost_budget_get,
            cost::cost_budget_set,
            cost::cost_guard_check,
            cost::cost_price_baseline_apply,
            portable::project_export_movable,
            exportdoc::export_process_docs,
            portable::project_import_movable,
            portable::project_paths_absolutize,
            portable::project_paths_report,
            projects::project_trash_list,
            projects::project_soft_delete,
            projects::project_restore,
            projects::project_purge,
            crew::crew_start,
            crew::crew_report,
            crew::crew_pause,
            crew::crew_stop,
            crew::crew_resume,
            crew::crew_state,
            crew::crew_messages,
            crew::crew_message_upsert,
            crew::crew_message_pending,
            crew::crew_run_get,
            crew::crew_recover,
    crew::crew_plan,
            llm::llm_generate,
            llm::llm_dump_raw,
            skills::skill_list,
            skills::skill_preview,
            skills::skill_user_list,
            skills::skill_user_install,
            skills::skill_user_update,
            skills::skill_user_uninstall,
            media::ffmpeg_probe,

            media::net_proxy_set,
            media::image_generate,
            media::shot_image_edit,
            media::shot_pose_refs,
            media::pose_ref_import,
            media::asset_image_generate,
            media::asset_sheet_generate,
            media::video_generate,
            media::shot_video_refs,
            media::shot_video_frame_options,
            media::shot_video_frame_import,
            media::tts_generate,
            media::audio_cleanup_orphans,
            media::compose_render,
            media::compose_cancel,
            task::task_list,
            assets::asset_list,
            assets::asset_photos,
            assets::asset_photo_adopt,
            assets::asset_photo_ensure_adopted,
            assets::asset_photo_delete,
            assets::episode_asset_readiness,
            assets::asset_frame_fit,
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
            subtitle_axis::subtitle_axis_cues,
            subtitle_axis::subtitle_axis_save,
            subtitle_axis::subtitle_axis_reset,
            subtitle_axis::subtitle_axis_srt,
            timeline::timeline_reorder,
            timeline::timeline_set_duration,
            timeline::timeline_rerender_shot,
            template_pack::template_pack_export,
            template_pack::template_pack_import,
            insight::insight_episode,
            auto_take::auto_take_rework_report,
            review_feedback::review_feedback_export,
            review_feedback::review_feedback_import,
            review_sheet::review_sheet_build,
            review_sheet::review_sheet_export,
            subtitle_axis::subtitle_axis_preview,
            applog::app_log_append,
            applog::app_log_path,
            applog::app_log_tail,
            diag::diagnostic_export,
            envcheck::env_check,
            media::shot_asset_adopt,
            wc::wc_list,
            wc::wc_accept,
            wc::wc_reject,
            wc::wc_accept_all,
            wc::wc_record,
            task::task_cancel,
            task::task_retry,
            task::task_retry_due,
            prompt_build::shot_prompt_build,
            prompt_build::shot_prompt_build_episode,
            shot_rework::shot_rework_prompt,
            candidate_rank::candidate_rank,
            audience_preview::audience_preview,
            cross_assets::cross_asset_list,
            cross_assets::cross_asset_upsert,
            cross_assets::cross_asset_delete,
            consistency_board::consistency_board,
            consistency_board::consistency_board_characters,
            asset_usage::asset_usage_list,
            asset_usage::asset_usage_overview,
            project_archive::project_archive,
            project_archive::project_unarchive,
            failed_sample::failed_sample_archive,
            failed_sample::failed_sample_list,
            failed_sample::failed_sample_delete,
            shot_template::shot_template_list,
            shot_template::shot_template_apply,
            shot_recipe::shot_recipe_capture,
            shot_recipe::shot_recipe_save,
            shot_recipe::shot_recipe_list,
            shot_recipe::shot_recipe_apply,
            shot_recipe::shot_recipe_delete,
            dialogue_tri_check::dialogue_tri_check,
            rework_pack::rework_pack_build,
            rework_pack::rework_pack_submit,
            project_health::project_health_score,
            compose_qa::compose_qa_report,
            version_diff::version_diff_script,
            version_diff::version_diff_shots,
            version_diff::version_diff_candidates,
            team_role::team_role_get,
            team_role::team_role_set,
            starter_demo::demo_project_seed,
            starter_demo::demo_project_info,
            work_order::work_order_generate,
            work_order::work_order_backfill,
            work_order::work_order_record,
            shot_panel::shot_cast_panel,
            shot_panel::shot_reference_preview,
            shot_panel::episode_production_plan,
            shot_panel::shot_scene_bind,
            shot_panel::episode_staleness_report,
            refimage::casting_impact,
            character_apply::character_apply_preview,
            character_apply::character_apply_all,
            character_apply::character_apply_undo,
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
                    Ok(conn) => {
                        // G-07 只读实例不做 WAL checkpoint（会写盘）
                        if !db::is_readonly(&conn) {
                            db::flush_on_exit(&conn);
                        }
                    }
                    Err(e) => storage::log_line(&format!("退出前落盘跳过：数据库锁失败 {e}")),
                }
            }
        }
    });
}
