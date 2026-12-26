import { invoke } from "../core";
import type { BackupResult, ID, ProbeInput, ProviderConfig, ProviderTestResult, StorageInfo } from "../types";

export const provider = {
  providers: () => invoke<ProviderConfig[]>("providers_list"),
  saveProvider: (config: Partial<ProviderConfig>) => invoke<ProviderConfig>("provider_upsert", { config }),
  deleteProvider: (id: ID) => invoke<boolean>("provider_delete", { id }),
  testProvider: (id: ID) => invoke<ProviderTestResult>("provider_test", { id }),
  /** 拉取模型列表（未保存也能用，base_url / api_key 直接传入） */
  fetchModels: (input: ProbeInput) =>
    invoke<ProviderTestResult>("provider_models", {
      id: input.id ?? null,
      base_url: input.base_url ?? null,
      api_key: input.api_key ?? null,
      timeout_sec: input.timeout_sec ?? null,
    }),
  /** 测试连接（未保存也能用） */
  probeProvider: (input: ProbeInput) =>
    invoke<ProviderTestResult>("provider_probe", {
      id: input.id ?? null,
      base_url: input.base_url ?? null,
      api_key: input.api_key ?? null,
      timeout_sec: input.timeout_sec ?? null,
    }),

  storage: () => invoke<StorageInfo>("storage_info"),
  pickDirectory: () => invoke<string>("storage_pick_dir"),
  openDirectory: (dir: string) => invoke<boolean>("storage_open", { dir }),
  setStorageRoot: (dir: string) => invoke<StorageInfo>("storage_set_root", { dir }),
  resetStorageRoot: () => invoke<StorageInfo>("storage_reset_root"),
  /**
   * 备份当前库：后端 `project_backup` 走 `VACUUM INTO`，在库所在目录产出
   * `project.备份-YYYYMMDD-HHmmss.db`（单文件完整库，不含 -wal/-shm）。
   * 返回值带 path / dir / bytes / project_count / wal_note / message。
   */
  backupProject: () => invoke<BackupResult>("project_backup"),

  /** 显式设置网络代理（默认直连；关掉即直连，下一次请求生效） */
  netProxySet: (enabled: boolean, url?: string | null) =>
    invoke<{ ok: boolean; enabled: boolean }>("net_proxy_set", {
      enabled,
      url: url ?? null,
    }),
};
