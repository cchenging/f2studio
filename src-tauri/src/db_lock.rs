//! G-07 并发写保护：同一 project.db 只允许一个实例持有写锁。
//!
//! 实现要点：
//! - 锁文件与数据库同目录、名为 `<db_file>.lock`，用 Windows `LockFileEx` 排他锁（不阻塞）；
//!   进程退出 / 崩溃时内核自动释放，不会留下需要人工清理的陈旧锁文件。
//! - 抢不到锁的实例进入**只读模式**：连接以 `SQLITE_OPEN_READ_ONLY` 打开，
//!   所有写命令在 SQLite 层直接失败，从根上杜绝双窗口互相覆盖。
//! - 锁文件正文记录持锁进程 PID 与启动时间，供只读实例给出明确中文提示。

use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

pub struct InstanceLock {
    #[cfg(not(windows))]
    id: u64,
    /// 锁文件路径（<db_file>.lock）
    path: PathBuf,
    /// 数据库路径（仅用于提示文案）
    db_file: PathBuf,
    readonly: bool,
    owner: String,
    #[cfg(windows)]
    file: Option<File>,
    #[cfg(not(windows))]
    _guard: Option<File>,
}

pub fn lock_path_of(db_file: &Path) -> PathBuf {
    let mut s = db_file.as_os_str().to_os_string();
    s.push(".lock");
    PathBuf::from(s)
}

/// 持锁者信息单独放一个文件：Windows 排他锁会同时拒绝其他句柄**读取**被锁字节，
/// 所以不能把 pid 写进被锁的 .lock 文件里再让第二实例读。
fn owner_path_of(lock_path: &Path) -> PathBuf {
    let mut s = lock_path.as_os_str().to_os_string();
    s.push(".owner");
    PathBuf::from(s)
}

/// 尝试独占当前工程。返回值始终有效：`is_readonly() == true` 表示另一实例已占用。
pub fn acquire(db_file: &Path) -> Result<InstanceLock, String> {
    let path = lock_path_of(db_file);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建工程锁目录失败: {e}"))?;
    }
    let mut file = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .open(&path)
        .map_err(|e| format!("打开工程锁文件失败: {e}"))?;

    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let me = format!("pid={} time={}", std::process::id(), chrono::Utc::now().to_rfc3339());

    match try_exclusive(&mut file, &path, id) {
        Ok(true) => {
            // 写入持锁者信息（不截断文件，避免影响已持有的字节锁区间）
            let _ = std::fs::write(owner_path_of(&path), me.as_bytes());
            Ok(InstanceLock {
                #[cfg(not(windows))]
                id,
                path,
                db_file: db_file.to_path_buf(),
                readonly: false,
                owner: me,
                #[cfg(windows)]
                file: Some(file),
                #[cfg(not(windows))]
                _guard: Some(file),
            })
        }
        Ok(false) => {
            let owner = std::fs::read_to_string(owner_path_of(&path))
                .unwrap_or_default()
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            Ok(InstanceLock {
                #[cfg(not(windows))]
                id,
                path,
                db_file: db_file.to_path_buf(),
                readonly: true,
                owner: if owner.is_empty() { "另一实例".into() } else { owner },
                #[cfg(windows)]
                file: None,
                #[cfg(not(windows))]
                _guard: None,
            })
        }
        Err(e) => Err(e),
    }
}

impl InstanceLock {
    pub fn is_readonly(&self) -> bool {
        self.readonly
    }

    /// 给前端的只读提示文案（主实例返回空串）
    pub fn hint(&self) -> String {
        if !self.readonly {
            return String::new();
        }
        format!(
            "同一工程（{}）已被另一窗口占用（{}），本窗口已切换为只读模式。请关闭另一窗口后重新打开本窗口，再编辑内容。",
            self.db_file.display(),
            self.owner
        )
    }

    pub fn info_json(&self) -> Value {
        json!({
            "read_only": self.readonly,
            "lock_path": self.path.to_string_lossy(),
            "owner": if self.readonly { self.owner.clone() } else { String::new() },
            "hint": if self.readonly { self.hint() } else { String::new() },
        })
    }
}

impl Drop for InstanceLock {
    fn drop(&mut self) {
        #[cfg(windows)]
        if let Some(file) = self.file.take() {
            release_exclusive(&file);
            let _ = std::fs::remove_file(owner_path_of(&self.path));
        }
    }
}

#[cfg(windows)]
fn try_exclusive(file: &mut File, _path: &Path, _id: u64) -> Result<bool, String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::HANDLE;

    const LOCKFILE_FAIL_IMMEDIATELY: u32 = 0x0000_0001;
    const LOCKFILE_EXCLUSIVE_LOCK: u32 = 0x0000_0002;
    const ERROR_LOCK_VIOLATION: u32 = 33;
    const ERROR_IO_PENDING: u32 = 997;

    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        h_event: HANDLE,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LockFileEx(
            hfile: HANDLE,
            dwflags: u32,
            dwreserved: u32,
            number_of_bytes_to_lock_low: u32,
            number_of_bytes_to_lock_high: u32,
            lpoverlapped: *mut Overlapped,
        ) -> i32;
        fn GetLastError() -> u32;
    }

    let mut ov = Overlapped {
        internal: 0,
        internal_high: 0,
        offset: 0,
        offset_high: 0,
        h_event: std::ptr::null_mut(),
    };
    let handle = file.as_raw_handle() as HANDLE;
    let ok = unsafe {
        LockFileEx(
            handle,
            LOCKFILE_FAIL_IMMEDIATELY | LOCKFILE_EXCLUSIVE_LOCK,
            0,
            1,
            0,
            &mut ov,
        )
    };
    if ok != 0 {
        return Ok(true);
    }
    let err = unsafe { GetLastError() };
    if err == ERROR_LOCK_VIOLATION || err == ERROR_IO_PENDING {
        return Ok(false);
    }
    Err(format!("获取工程独占锁失败（Windows 错误码 {err}）"))
}

#[cfg(windows)]
fn release_exclusive(file: &File) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::HANDLE;

    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        h_event: HANDLE,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn UnlockFileEx(
            hfile: HANDLE,
            dwreserved: u32,
            number_of_bytes_to_unlock_low: u32,
            number_of_bytes_to_unlock_high: u32,
            lpoverlapped: *mut Overlapped,
        ) -> i32;
    }

    let mut ov = Overlapped {
        internal: 0,
        internal_high: 0,
        offset: 0,
        offset_high: 0,
        h_event: std::ptr::null_mut(),
    };
    unsafe {
        UnlockFileEx(file.as_raw_handle() as HANDLE, 0, 1, 0, &mut ov);
    }
}

/// 非 Windows 开发/测试环境：仅实现同进程内互斥（生产目标为 Windows，由 LockFileEx 保证跨进程互斥）。
#[cfg(not(windows))]
fn try_exclusive(_file: &mut File, path: &Path, id: u64) -> Result<bool, String> {
    use std::sync::Mutex;
    static HELD: Mutex<Vec<(PathBuf, u64)>> = Mutex::new(Vec::new());
    let mut held = HELD.lock().map_err(|e| format!("进程锁状态异常: {e}"))?;
    let key = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    if held.iter().any(|(p, _)| p == &key) {
        return Ok(false);
    }
    held.push((key, id));
    Ok(true)
}

#[cfg(not(windows))]
impl Drop for InstanceLock {
    fn drop(&mut self) {
        use std::sync::Mutex;
        static HELD: Mutex<Vec<(PathBuf, u64)>> = Mutex::new(Vec::new());
        if let Ok(mut held) = HELD.lock() {
            held.retain(|(_, id)| *id != self.id);
        }
        let _ = std::fs::remove_file(owner_path_of(&self.path));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("f2studio_db_lock_{}_{}", tag, NEXT_ID.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("project.db")
    }

    #[test]
    fn lock_path_appends_suffix() {
        let p = Path::new("D:/work/data/project.db");
        assert_eq!(lock_path_of(p), PathBuf::from("D:/work/data/project.db.lock"));
    }

    #[test]
    fn second_acquire_is_readonly_then_recovers_after_drop() {
        let db = temp_db("two_instances");
        let first = acquire(&db).unwrap();
        assert!(!first.is_readonly(), "首个实例应拿到写锁");
        assert!(first.info_json()["read_only"] == json!(false));
        assert!(first.hint().is_empty());

        // 进程内第二个句柄与首个句柄也会冲突（Windows LockFileEx 按句柄排他）
        let second = acquire(&db).unwrap();
        assert!(second.is_readonly(), "同一 project.db 的第二实例必须只读");
        assert!(second.info_json()["hint"].as_str().unwrap().contains("只读模式"));
        assert!(second.info_json()["owner"].as_str().unwrap().contains("pid="));

        drop(first);
        let third = acquire(&db).unwrap();
        assert!(!third.is_readonly(), "写锁释放后应可恢复编辑");

        drop(second);
        drop(third);
        let _ = std::fs::remove_dir_all(db.parent().unwrap());
    }
}
