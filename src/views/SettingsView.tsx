import { useCallback, useEffect, useState } from "react";
import { Activity, FolderOpen, HardDrive, Loader2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { api, type ModelInfo, type ProviderConfig, type ProviderKind, type StorageInfo } from "../lib/api";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, SectionTitle, Select } from "../components/ui";
import { cn, fmtSize } from "../lib/utils";

const KINDS: { key: ProviderKind; label: string; hint: string }[] = [
  { key: "text", label: "文本", hint: "剧本、大纲、提示词润色" },
  { key: "image", label: "图像", hint: "分镜出图、角色参考图" },
  { key: "video", label: "视频", hint: "图生视频，单段 ≤12 秒" },
  { key: "tts", label: "语音", hint: "配音合成，需可商用音色" },
];

/** 常用厂商预设：选中即回填 base_url 与默认模型，只需再补 API Key */
const PRESETS: Record<ProviderKind, { name: string; base: string; model: string }[]> = {
  text: [
    { name: "OpenAI", base: "https://api.openai.com/v1", model: "gpt-4o-mini" },
    { name: "DeepSeek", base: "https://api.deepseek.com/v1", model: "deepseek-chat" },
    { name: "通义千问 DashScope", base: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
    { name: "Moonshot Kimi", base: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k" },
    { name: "智谱 GLM", base: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-flash" },
    { name: "硅基流动 SiliconFlow", base: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-7B-Instruct" },
    { name: "OpenRouter", base: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
    { name: "Ollama 本地", base: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b" },
    { name: "magpie 本地", base: "http://127.0.0.1:3425", model: "" },
  ],
  image: [
    { name: "Agnes Image", base: "https://apihub.agnes-ai.com/v1", model: "agnes-image-2.1-flash" },
    { name: "OpenAI 图像", base: "https://api.openai.com/v1", model: "gpt-image-1" },
    { name: "硅基流动 Kolors", base: "https://api.siliconflow.cn/v1", model: "Kwai-Kolors/Kolors" },
    { name: "SD WebUI", base: "http://127.0.0.1:7860", model: "sd_xl_base_1.0" },
  ],
  video: [
    { name: "电信 Xing-Video", base: "https://api-maas.teleai.com.cn", model: "Xing-Video2.1" },
    { name: "Agnes Video", base: "https://apihub.agnes-ai.com/v1", model: "agnes-video-2.5" },
    { name: "硅基流动 Wan", base: "https://api.siliconflow.cn/v1", model: "Wan-AI/Wan2.1-I2V-14B-720P" },
    { name: "ComfyUI 本地", base: "http://127.0.0.1:8188", model: "wan2.1-i2v" },
  ],
  tts: [
    { name: "Edge-TTS", base: "local://edge-tts", model: "zh-CN-YunxiNeural" },
    { name: "CosyVoice", base: "http://127.0.0.1:5000", model: "cosyvoice-v1" },
  ],
};

const blank = (kind: ProviderKind): Partial<ProviderConfig> => ({
  kind,
  name: "",
  base_url: "",
  model: "",
  concurrency: 2,
  timeout_sec: 120,
  priority: 10,
  enabled: 1,
  price_in: 0,
  price_out: 0,
});

type ProbeState = { ok: boolean; text: string };

export function SettingsView() {
  const [kind, setKind] = useState<ProviderKind>("text");
  const [rows, setRows] = useState<ProviderConfig[]>([]);
  /** 列表读取失败时保留原数据并把错误显示出来，而不是静默清空成"没有通道" */
  const [loadError, setLoadError] = useState<string>("");
  /** 保存成功后的落地提示：明确告诉用户存进了哪个标签页 */
  const [savedTip, setSavedTip] = useState<string>("");
  const [editing, setEditing] = useState<Partial<ProviderConfig> | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<string>("");
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string; latency_ms: number }>>({});
  /** 参考图能力探测结果（每个通道一条） */
  const [refProbe, setRefProbe] = useState<Record<string, string>>({});
  const [refBusy, setRefBusy] = useState("");

  /** 手动重新探测某图像通道是否支持参考图（edits） */
  async function probeRef(id: string) {
    setRefBusy(id);
    try {
      const r = await api.imageRefProbe(id);
      setRefProbe((m) => ({
        ...m,
        [id]: r.supports_reference
          ? `支持参考图（edits）${r.bytes ? ` · 返回 ${r.bytes} 字节` : ""}`
          : `不支持参考图：${r.error ?? "未知原因"}${r.unsupported ? "（已记为 none，出图会自动降级纯文生图）" : ""}`,
      }));
    } catch (e) {
      setRefProbe((m) => ({ ...m, [id]: `探测失败：${String(e)}` }));
    } finally {
      setRefBusy("");
    }
  }
  const [info, setInfo] = useState<{ name: string; version: string; db_path: string; runtime: string } | null>(null);

  // 弹窗内的探测状态
  const [probing, setProbing] = useState<"" | "test" | "models">("");
  const [probeMsg, setProbeMsg] = useState<ProbeState | null>(null);
  const [modelList, setModelList] = useState<ModelInfo[]>([]);

  // 存储位置
  const [store, setStore] = useState<StorageInfo | null>(null);
  const [storeBusy, setStoreBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await api.providers();
      setRows(list);
      setLoadError("");
    } catch (e) {
      // 以前这里直接 setRows([])：读取失败会伪装成"一条通道都没有"，
      // 四个标签页同时显示空状态，用户会误判成"配置丢了/视频配不上"。
      setLoadError(String(e));
    }
  }, []);

  const loadStore = useCallback(async () => {
    try {
      setStore(await api.storage());
    } catch {
      setStore(null);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadStore();
    void api.info().then(setInfo).catch(() => setInfo(null));
  }, [load, loadStore]);

  const list = rows.filter((r) => r.kind === kind);

  /** 弹窗内正在编辑的类型：编辑已有通道时跟记录自身的 kind 走，新建时跟标签页走 */
  const editKind: ProviderKind = (editing?.kind as ProviderKind | undefined) ?? kind;
  const kindLabel = (k: ProviderKind) => KINDS.find((x) => x.key === k)?.label ?? k;

  function openEdit(partial: Partial<ProviderConfig>) {
    setSavedTip("");
    setEditing({ ...partial, kind: (partial.kind as ProviderKind | undefined) ?? kind });
    setApiKey("");
    setProbeMsg(null);
    setModelList([]);
    setProbing("");
  }

  /**
   * 新建时在弹窗内切换类型。
   * 必须连带清空名称/地址/模型：文本的模型名留在视频通道上，保存后必然连不通。
   */
  function switchKind(next: ProviderKind) {
    if (!editing || editing.id) return;
    setEditing({ ...blank(next), id: undefined });
    setApiKey("");
    setProbeMsg(null);
    setModelList([]);
    setProbing("");
  }

  async function save() {
    if (!editing) return;
    const name = String(editing.name ?? "").trim();
    const base = String(editing.base_url ?? "").trim();
    if (!name || !base) {
      alert("通道名称与 Base URL 必填");
      return;
    }
    // 关键修复：提交的是「弹窗里的类型」，不是「当前标签页的 kind」。
    // 以前无条件写 kind（标签页 state），用户在文本标签下建视频通道会被静默存成 text。
    const targetKind = editKind;
    setBusy(true);
    try {
      const saved = await api.saveProvider({
        ...editing,
        kind: targetKind,
        api_key_masked: apiKey ? undefined : editing.api_key_masked,
        // 明文 key 只在此处一次性递交后端加密，前端不保存
        ...(apiKey ? ({ api_key: apiKey } as unknown as Partial<ProviderConfig>) : {}),
      });
      const savedKind = (saved?.kind as ProviderKind | undefined) ?? targetKind;
      const savedName = String(saved?.name ?? name);
      const savedModel = String(saved?.model ?? "");
      setApiKey("");
      setEditing(null);
      // 保存后自动跳到实际落库的标签页，避免"存了却在当前标签看不见"
      setKind(savedKind);
      await load();
      setSavedTip(`已保存到「${kindLabel(savedKind)}」通道：${savedName}${savedModel ? ` · 模型 ${savedModel}` : ""}`);
    } catch (e) {
      alert(`保存失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function test(p: ProviderConfig) {
    setTesting(p.id);
    try {
      const r = await api.testProvider(p.id);
      setResults((m) => ({ ...m, [p.id]: r }));
    } catch (e) {
      setResults((m) => ({ ...m, [p.id]: { ok: false, message: String(e), latency_ms: 0 } }));
    } finally {
      setTesting("");
    }
  }

  async function remove(p: ProviderConfig) {
    if (!confirm(`删除通道「${p.name}」？`)) return;
    await api.deleteProvider(p.id);
    await load();
  }

  /** 弹窗内：测试连接（未保存也能测） */
  async function probeInModal() {
    if (!editing) return;
    const base = String(editing.base_url ?? "").trim();
    if (!base) {
      setProbeMsg({ ok: false, text: "先填 Base URL" });
      return;
    }
    setProbing("test");
    setProbeMsg(null);
    try {
      const r = await api.probeProvider({
        id: editing.id,
        base_url: base,
        api_key: apiKey || undefined,
        timeout_sec: Number(editing.timeout_sec ?? 30),
      });
      setProbeMsg({ ok: r.ok, text: `${r.message}（${r.latency_ms}ms）` });
      if (r.ok && r.models && r.models.length > 0) setModelList(r.models);
    } catch (e) {
      setProbeMsg({ ok: false, text: String(e) });
    } finally {
      setProbing("");
    }
  }

  /** 弹窗内：获取模型列表 */
  async function fetchModels() {
    if (!editing) return;
    const base = String(editing.base_url ?? "").trim();
    if (!base) {
      setProbeMsg({ ok: false, text: "先填 Base URL" });
      return;
    }
    setProbing("models");
    setProbeMsg(null);
    try {
      const r = await api.fetchModels({
        id: editing.id,
        base_url: base,
        api_key: apiKey || undefined,
        timeout_sec: Number(editing.timeout_sec ?? 30),
      });
      if (r.ok) {
        const models = r.models ?? [];
        setModelList(models);
        setProbeMsg({ ok: true, text: `${r.message} · 点下面任意模型即可回填默认模型` });
        if (models.length === 1) setEditing((s) => ({ ...(s ?? {}), model: models[0].id }));
      } else {
        setModelList([]);
        setProbeMsg({ ok: false, text: r.message });
      }
    } catch (e) {
      setModelList([]);
      setProbeMsg({ ok: false, text: String(e) });
    } finally {
      setProbing("");
    }
  }

  async function changeRoot() {
    try {
      const dir = await api.pickDirectory();
      if (!dir) return;
      if (!confirm(`把数据库、导出成片与素材迁到：\n${dir}\n\n旧目录里的文件会复制过去，不会删除。继续？`)) return;
      setStoreBusy(true);
      const r = await api.setStorageRoot(dir);
      setStore(r);
      await loadStore();
      alert(r.message ?? "已切换存储位置");
    } catch (e) {
      alert(`切换失败：${String(e)}`);
    } finally {
      setStoreBusy(false);
    }
  }

  async function resetRoot() {
    if (!confirm("恢复到默认位置（软件目录下的 data 目录）？现有数据会复制过去，不会删除。")) return;
    setStoreBusy(true);
    try {
      const r = await api.resetStorageRoot();
      setStore(r);
      await loadStore();
      alert(r.message ?? "已恢复默认");
    } catch (e) {
      alert(`恢复失败：${String(e)}`);
    } finally {
      setStoreBusy(false);
    }
  }

  async function openDir(dir?: string) {
    if (!dir) return;
    try {
      await api.openDirectory(dir);
    } catch (e) {
      alert(`打开失败：${String(e)}`);
    }
  }

  return (
    <div className="space-y-4">
      <SectionTitle extra={<span className="text-[12px] text-ink-500">{info ? `${info.name} v${info.version} · ${info.runtime}` : ""}</span>}>
        存储位置
      </SectionTitle>

      <Card className="space-y-2.5 px-3 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <HardDrive size={14} className="text-ink-400" />
          <span className="text-[12.5px] text-ink-200">当前根目录</span>
          <code title={store?.root ?? ""} className="min-w-0 max-w-full flex-1 basis-[260px] truncate rounded bg-ink-900/60 px-1.5 py-0.5 font-mono text-[12px] text-ink-300">{store?.root ?? "-"}</code>
          {store ? <Badge tone={store.is_default ? "ok" : "accent"}>{store.is_default ? "默认（软件目录）" : "自定义"}</Badge> : null}
          {store && !store.writable ? <Badge tone="err">不可写</Badge> : null}
          <div className="ml-auto flex items-center gap-1">
            <Button size="sm" variant="outline" disabled={storeBusy} onClick={() => void changeRoot()}>
              {storeBusy ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} />} 更改目录
            </Button>
            <Button size="sm" variant="ghost" disabled={storeBusy} onClick={() => void resetRoot()}>
              <RotateCcw size={13} /> 恢复默认
            </Button>
          </div>
        </div>

        <div className="grid gap-1.5">
          {[
            { label: "数据库", value: store?.db_path },
            { label: "导出成片", value: store?.exports_dir },
            { label: "素材（图片/视频/参考图）", value: store?.assets_dir },
            { label: "启动日志", value: store?.log_path },
          ].map((it) => (
            <div key={it.label} className="flex items-center gap-2 text-[12px]">
              <span className="w-[150px] shrink-0 text-ink-500">{it.label}</span>
              <code title={it.value ?? ""} className="min-w-0 flex-1 truncate rounded bg-ink-900/50 px-1.5 py-0.5 font-mono text-ink-300">{it.value ?? "-"}</code>
              <Button size="sm" variant="ghost" onClick={() => void openDir(it.value)}>
                <FolderOpen size={12} /> 打开
              </Button>
            </div>
          ))}
        </div>

        {store ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-ink-800 pt-2 text-[12px] text-ink-400">
            <span>库文件</span>
            <Badge tone={store.db_exists ? "ok" : "err"}>{store.db_exists ? "已存在" : "尚未创建"}</Badge>
            <span>项目 {store.project_count ?? 0} 个</span>
            <span>· {fmtSize(store.db_size ?? 0)}</span>
          </div>
        ) : null}

        {/* 换库是"数据凭空消失"的头号原因，必须明着说，不能静默 */}
        {store?.fallback_reason ? (
          <p className="rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1.5 text-[12px] text-amber-300">
            本次启动发生了根目录回退：{store.fallback_reason}
          </p>
        ) : null}
        {store?.migrate_note ? (
          <p className="rounded border border-sky-500/40 bg-sky-500/5 px-2 py-1.5 text-[12px] text-sky-300">
            本次启动已迁移数据：{store.migrate_note}
          </p>
        ) : null}

        <p className="text-[12px] text-ink-400">
          默认落在软件自身目录下的 data 文件夹（便携式，整个目录可搬），装到不可写位置时自动回退到用户数据目录。切换位置只复制不删除旧文件；数据库走 VACUUM INTO 快照，不会带走正在使用的 -wal / -shm。
        </p>
      </Card>

      <SectionTitle extra={<span className="text-[12px] text-ink-500">{info ? info.db_path : ""}</span>}>模型通道</SectionTitle>

      <div className="flex items-center gap-1 border-b border-ink-800">
        {KINDS.map((k) => (
          <button
            key={k.key}
            onClick={() => setKind(k.key)}
            className={cn(
              "f2-focus -mb-px border-b-2 px-3 py-2 text-[12.5px] font-medium transition-colors",
              kind === k.key ? "border-ember-500 text-ink-100" : "border-transparent text-ink-500 hover:text-ink-200",
            )}
          >
            {k.label}
            <span className="ml-1.5 text-[11.5px] text-ink-400">{rows.filter((r) => r.kind === k.key).length}</span>
          </button>
        ))}
        <div className="ml-auto pb-1.5">
          <Button variant="primary" size="sm" onClick={() => openEdit(blank(kind))}>
            <Plus size={13} /> 新增{KINDS.find((k) => k.key === kind)!.label}通道
          </Button>
        </div>
      </div>

      <p className="text-[12px] text-ink-400">{KINDS.find((k) => k.key === kind)!.hint} · API Key 使用 Windows DPAPI 加密落库，界面只回显尾号</p>

      {loadError ? (
        <div className="rounded border border-red-500/30 bg-red-500/10 px-2 py-1.5 text-[12px] text-red-300">
          通道列表读取失败：{loadError}
          <button className="ml-2 underline" onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : null}

      {savedTip ? (
        <div className="flex items-center gap-2 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5 text-[12px] text-emerald-300">
          {savedTip}
          <button className="ml-auto text-ink-400 underline" onClick={() => setSavedTip("")}>
            知道了
          </button>
        </div>
      ) : null}

      {list.length === 0 ? (
        <EmptyState
          title={`还没有${KINDS.find((k) => k.key === kind)!.label}通道`}
          desc={
            kind === "video"
              ? "视频生成必须至少有一条启用的「视频」通道，否则单镜出视频会直接报没有可用的 video 通道。点下面的「电信 Xing-Video」预设最快：它自带 Base URL 与 Xing-Video2.1 模型，只需再补 API Key。"
              : "点下面的厂商预设快速建一条，只需再补 API Key；本地通道（Ollama / ComfyUI / SD WebUI / magpie）不需要 Key。"
          }
          action={
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              {PRESETS[kind].map((p) => (
                <Button key={p.name} size="sm" onClick={() => openEdit({ ...blank(kind), name: p.name, base_url: p.base, model: p.model })}>
                  + {p.name}
                </Button>
              ))}
            </div>
          }
        />
      ) : (
        <div className="space-y-2">
          {list.map((p) => {
            const r = results[p.id];
            return (
              <Card key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <div className="min-w-[160px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-medium text-ink-100">{p.name}</span>
                    <Badge tone={Number(p.enabled) ? "ok" : "neutral"}>{Number(p.enabled) ? "启用" : "停用"}</Badge>
                    <Badge tone="neutral">P{p.priority}</Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-ink-400">{p.base_url}</div>
                </div>
                <div className="text-[12px] text-ink-400">
                  模型 <span className="text-ink-200">{p.model || "-"}</span>
                </div>
                <div className="text-[12px] text-ink-400">
                  Key <span className="font-mono text-ink-300">{p.api_key_masked || "未设置"}</span>
                </div>
                <div className="text-[12px] text-ink-400">并发 {p.concurrency}</div>
                {r ? <Badge tone={r.ok ? "ok" : "err"}>{r.ok ? `通 ${r.latency_ms}ms` : "不通"}</Badge> : null}
                <div className="ml-auto flex items-center gap-1">
                  {p.kind === "image" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={refBusy === p.id}
                      title="探测该图像通道是否支持 /v1/images/edits（参考图）。不支持会自动降级纯文生图"
                      onClick={() => void probeRef(p.id)}
                    >
                      {refBusy === p.id ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
                      {refBusy === p.id ? "探测中" : "探测参考图"}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" disabled={testing === p.id} onClick={() => void test(p)}>
                    <Activity size={13} /> {testing === p.id ? "检测中" : "测试连接"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openEdit(p)}>
                    编辑
                  </Button>
                  <Button size="sm" variant="ghost" className="text-red-400/80 hover:text-red-300" onClick={() => void remove(p)}>
                    <Trash2 size={13} />
                  </Button>
                </div>
                {r && !r.ok ? <div className="w-full text-[12px] text-red-400/90">{r.message}</div> : null}
                {refProbe[p.id] ? (
                  <div className="w-full text-[12px] leading-5 text-ink-400">{refProbe[p.id]}</div>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={!!editing}
        title={`${editing?.id ? "编辑" : "添加"}${kindLabel(editKind)}通道`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "保存中…" : "保存"}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-2">
          <Field label="厂商预设" hint="选中后自动填好地址与常用模型">
            <Select
              value=""
              onChange={(e) => {
                const p = PRESETS[editKind].find((x) => x.name === e.target.value);
                if (p) setEditing((s) => ({ ...(s ?? {}), name: p.name, base_url: p.base, model: p.model }));
              }}
            >
              <option value="">— 选择厂商 —</option>
              {PRESETS[editKind].map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="类型"
            hint={
              editing?.id
                ? "已有通道的类型不可修改；要换类型请新建一条"
                : "决定这条通道落在哪个标签页，保存后自动跳转"
            }
          >
            {editing?.id ? (
              <Select value={editKind} disabled title="已有通道的类型不可修改">
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Select value={editKind} onChange={(e) => switchKind(e.target.value as ProviderKind)}>
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="通道名称">
          <Input value={String(editing?.name ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), name: e.target.value }))} />
        </Field>
        <Field label="Base URL" hint="填 https://api.xxx.com/v1 或本地 http://127.0.0.1:端口 均可">
          <Input value={String(editing?.base_url ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), base_url: e.target.value }))} placeholder="https://api.example.com/v1" />
        </Field>
        <Field label="API Key" hint="留空表示不修改；保存后仅存密文，界面回显尾号">
          <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={editing?.api_key_masked ? `已存 ${editing.api_key_masked}` : "sk-..."} />
        </Field>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={probing !== ""} onClick={() => void probeInModal()}>
            {probing === "test" ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />} 测试连接
          </Button>
          <Button size="sm" variant="outline" disabled={probing !== ""} onClick={() => void fetchModels()}>
            {probing === "models" ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} 获取模型
          </Button>
          <span className="text-[12px] text-ink-400">未保存也能测，验证通过再保存</span>
        </div>

        {probeMsg ? (
          <div className={cn("rounded px-2 py-1.5 text-[12px]", probeMsg.ok ? "bg-emerald-500/10 text-emerald-300" : "bg-red-500/10 text-red-300")}>
            {probeMsg.text}
          </div>
        ) : null}

        <Field label="默认模型" hint="可手填，也可点「获取模型」后从列表里点选">
          <Input value={String(editing?.model ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), model: e.target.value }))} />
        </Field>

        {modelList.length > 0 ? (
          <div className="max-h-[144px] overflow-y-auto rounded border border-ink-800 p-1.5">
            <div className="flex flex-wrap gap-1">
              {modelList.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setEditing((s) => ({ ...(s ?? {}), model: m.id }))}
                  className={cn(
                    "f2-focus rounded px-1.5 py-1 text-left text-[12px] transition-colors",
                    String(editing?.model ?? "") === m.id ? "bg-ember-500/20 text-ember-300" : "bg-ink-900/60 text-ink-300 hover:bg-ink-800",
                  )}
                  title={m.owned_by || m.id}
                >
                  {m.id}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-3 gap-2">
          <Field label="并发上限">
            <Input type="number" min={1} value={Number(editing?.concurrency ?? 2)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), concurrency: Number(e.target.value) }))} />
          </Field>
          <Field label="超时(秒)">
            <Input type="number" min={5} value={Number(editing?.timeout_sec ?? 120)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), timeout_sec: Number(e.target.value) }))} />
          </Field>
          <Field label="优先级">
            <Input type="number" min={1} value={Number(editing?.priority ?? 10)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), priority: Number(e.target.value) }))} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="单价（元/千次·入）">
            <Input type="number" step={0.001} value={Number(editing?.price_in ?? 0)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), price_in: Number(e.target.value) }))} />
          </Field>
          <Field label="单价（元/千次·出）">
            <Input type="number" step={0.001} value={Number(editing?.price_out ?? 0)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), price_out: Number(e.target.value) }))} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input type="checkbox" checked={Number(editing?.enabled ?? 1) !== 0} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), enabled: e.target.checked ? 1 : 0 }))} className="accent-[#e08a3c]" />
          启用该通道
        </label>
      </Modal>
    </div>
  );
}
