/**
 * 设置页的状态与副作用（原 SettingsView 的全部逻辑原样搬出，只把组件改成 hook）。
 * 面板通过 props 拿这一个对象，不各自新增后端命令；分组切换只切可见性，状态因此不会丢。
 *
 * 2026-12-22 P3 拆分：本地偏好 / 模型配置 / 存储备份 / 本地维护四组各持自己的状态，
 * 本文件只做装配与首次加载（返回键与顺序不变）。
 */
import { useEffect } from "react";
import { api } from "../../lib/api";
import { useSettingsMaint } from "./settingsMaint";
import { useSettingsProviders } from "./settingsProviders";
import { useSettingsStorage } from "./settingsStorage";

export function useSettings() {
  const providers = useSettingsProviders();
  const storage = useSettingsStorage();
  const maint = useSettingsMaint();

  const { load, loadStore } = { load: providers.load, loadStore: storage.loadStore };
  const setInfo = storage.setInfo;

  useEffect(() => {
    void load();
    void loadStore();
    void api.info().then(setInfo).catch(() => setInfo(null));
  }, [load, loadStore]);

  // 面板按组取用：这里把各组的全部状态与处理器一次性交出去（键与原先一致）
  return {
    editKind: providers.editKind,
    kind: providers.kind,
    setKind: providers.setKind,
    rows: providers.rows,
    setRows: providers.setRows,
    loadError: providers.loadError,
    setLoadError: providers.setLoadError,
    savedTip: providers.savedTip,
    setSavedTip: providers.setSavedTip,
    editing: providers.editing,
    setEditing: providers.setEditing,
    apiKey: providers.apiKey,
    setApiKey: providers.setApiKey,
    busy: providers.busy,
    setBusy: providers.setBusy,
    testing: providers.testing,
    setTesting: providers.setTesting,
    results: providers.results,
    setResults: providers.setResults,
    refProbe: maint.refProbe,
    setRefProbe: maint.setRefProbe,
    refBusy: maint.refBusy,
    setRefBusy: maint.setRefBusy,
    pathStat: storage.pathStat,
    setPathStat: storage.setPathStat,
    portableMsg: storage.portableMsg,
    setPortableMsg: storage.setPortableMsg,
    portableBusy: storage.portableBusy,
    setPortableBusy: storage.setPortableBusy,
    audioMsg: maint.audioMsg,
    setAudioMsg: maint.setAudioMsg,
    audioBusy: maint.audioBusy,
    setAudioBusy: maint.setAudioBusy,
    info: storage.info,
    setInfo: storage.setInfo,
    probing: providers.probing,
    setProbing: providers.setProbing,
    probeMsg: providers.probeMsg,
    setProbeMsg: providers.setProbeMsg,
    modelList: providers.modelList,
    setModelList: providers.setModelList,
    logos: providers.logos,
    logoBusy: providers.logoBusy,
    modelFetching: providers.modelFetching,
    setModelFetching: providers.setModelFetching,
    fetchedModels: providers.fetchedModels,
    modelMsg: providers.modelMsg,
    proxy: providers.proxy,
    proxySaved: providers.proxySaved,
    proxyWarn: providers.proxyWarn,
    proxyStatus: providers.proxyStatus,
    commitProxy: providers.commitProxy,
    refreshProxyStatus: providers.refreshProxyStatus,
    store: storage.store,
    setStore: storage.setStore,
    storeBusy: storage.storeBusy,
    setStoreBusy: storage.setStoreBusy,
    backupBusy: storage.backupBusy,
    setBackupBusy: storage.setBackupBusy,
    backupResult: storage.backupResult,
    setBackupResult: storage.setBackupResult,
    backupErr: storage.backupErr,
    setBackupErr: storage.setBackupErr,
    backupCopied: storage.backupCopied,
    setBackupCopied: storage.setBackupCopied,
    load: providers.load,
    loadStore: storage.loadStore,
    list: providers.list,
    kindLabel: providers.kindLabel,
    cleanupAudio: maint.cleanupAudio,
    probeRef: maint.probeRef,
    modelChoicesOf: providers.modelChoicesOf,
    quickSetModel: providers.quickSetModel,
    openEdit: providers.openEdit,
    switchKind: providers.switchKind,
    save: providers.save,
    saveVendor: providers.saveVendor,
    test: providers.test,
    remove: providers.remove,
    probeInModal: providers.probeInModal,
    fetchModels: providers.fetchModels,
    fetchModelsFor: providers.fetchModelsFor,
    autoFetchAfterKey: providers.autoFetchAfterKey,
    saveCheckedModels: providers.saveCheckedModels,
    fetchLogoFor: providers.fetchLogoFor,
    fetchLogoForCustom: providers.fetchLogoForCustom,
    resetLogoFor: providers.resetLogoFor,
    changeRoot: storage.changeRoot,
    resetRoot: storage.resetRoot,
    openDir: storage.openDir,
    backupProject: storage.backupProject,
    copyBackupPath: storage.copyBackupPath,
  };
}

export type SettingsApi = ReturnType<typeof useSettings>;
