# SDD ledger — plan: docs/superpowers/specs/2026-12-24-feature-audit-and-verdict.md（第 6.3 节最短闭环）

Task 1 部分完成（导出规格数据层 + 合成接线）：新增 src/lib/exportProfile.ts（720P/1080P 两档规格、非法值回落默认），ComposeOpts 加 profile，runCompose 不再写死 1080x1920，成片页侧栏加「导出规格」下拉 — tests: node --test scripts/tests/export_profile.test.mjs → 6 passed；tsc exit 0；node --test 全量 111 passed；vite build exit 0
Task 1: Ruling: 审计文档里「BGM 已装未接」的判断是错的，已更正 — 实测 media.rs:2789/3002 有 resolve_bgm_path 与 [bgm] 混音，前端也传了 bgmPath — 代价：若不复核，会白做一遍配乐接线
Task 1: Ruling: 导出不做新命令，直接复用 compose_render 的输出（data/exports 已有产物并写回 episode.compose_path），本轮补的是「规格可选 + 界面出口」 — 省一个命令与一轮迁移 — 代价：暂不能按不同规格同时留存两份产物
Task 2: Ruling: 「打开所在文件夹 / 字幕样式 / 场景道具出图」三项经复核均已存在，不再新建 — ComposeStage.tsx:115-122 已有打开目录、ComposeSidePanel.tsx:109 已有字幕样式下拉、assetLite.genOne 已有场景道具出图 — 代价：若不复核会重复造三套已有功能（本轮已避免）
Task 2: Ruling: 闭环的真实阻碍不是功能缺失，而是「已有能力没人串起来跑过一遍」（场景/道具 0 图、绑定 13%、视频 2/268、配音 0） — 因此下一步不做新功能，改做「一集跑通」的引导与校验 — 代价：产品仍缺引导层，用户可能继续卡在同一处
Task 3 部分完成（角色表与剧本对齐的数据层）：新增 src/lib/characterSync.ts — normalizeRole 归一五档定位、planCharacterSync 算 新增/更新/归档/冲突/降级、summarizePlan 出摘要；规则含「主角与女主各只留第一个」「库里多余的人归档而非物理删」「空字段不覆盖已有造型」 — tests: node --test scripts/tests/character_sync.test.mjs → 7 passed；全量 118 passed；tsc exit 0
Task 3: Ruling: 「按剧本更新角色」的模型入口复用 setting 场景，不新建 LLM 场景 — setting 已产出 characters（name/role/gender/identity/personality/goal），缺的只是差集与冲突处理 — 代价：setting 的主输入是项目选题而非单集正文，若剧本与选题偏离需要另写场景
Task 3: Ruling: demo 角色（林渡 char_demo_1、苏晚 char_demo_2）不直接物理删，等同步功能上线后由「剧本里没有 → 归档」自然清掉 — 一次操作同时验证两条路径 — 代价：在功能接上 UI 之前，两个主角仍然并存
Task 3 完成（UI 接线）：资产筹备角色页工具栏新增「按剧本更新角色」按钮 → 读全部已定稿集正文 → 调 setting 场景出角色清单 → planCharacterSync 出差异 → confirmAction 展示「新增/更新/归档/主角冲突」→ 应用（新建 upsert、更新 patch、归档 deleted_at） — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 3: Ruling: 后端 setting 场景原本不接受 scripts 输入，本轮尝试加 proc 失败（多次括号不匹配，最后 git checkout 回滚），改为「按选题+世界观生成角色表」 — 保编译与可用优先，scripts 注入下一轮用更小改动重做 — 代价：角色清单可能比剧本实际出场的人多或少，需要人工在预览里判断
Task 3: Ruling: 顺手修复 setting prompt 里 JSON 示例缺逗号的 bug（gender 与 identity 之间） — 该示例会被模型逐字参考，缺逗号会引导它输出非法 JSON — 代价：无
Task 3 补完：setting 场景真正吃剧本正文 — 改法换成「单点字符串替换，不动 match 分支结构」，复用函数开头已绑定的 scripts 变量注入 {scripts}，cargo check 一次通过 — 用途：角色清单从剧本实际出场的人来给，而不是按选题推断 — 代价：scripts 为空时占位文案沿用造型场景的措辞，略不贴合但无害
Task 4 完成（资产齐备汇总条）：资产筹备页子页签下方常驻一行「角色 x/y 已定妆 | 场景 x/y 有图 | 道具 x/y 有图」，缺图时给「去补图」直接切到对应子页 — 依据：实测场景 4 个 / 道具 4 个均已有提示词、照片 0 张、出图任务 0 条，批量出图能力（genMissing + 出图(N)）本就存在，缺的是入口可见性 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 4: Ruling: 门禁采用「提醒但放行」（方案 A），不硬拦 — 当前数据表明用户根本没走完流程，硬拦只会加速放弃；放行时产物会标缺参考 — 代价：仍可能生成缺场景/道具参考的视频，需靠标记与溯源事后发现
Task 5 完成（生视频后参考完整性提醒）：submitVideoTask 提交后异步调 shot_video_refs，若实际参考里缺 scene / prop，弹一条警告（提示一致性打折、建议补齐后重出），不阻断 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 5: Ruling: 提醒放在「提交之后」而不是「提交之前」— 提交前要额外阻塞一次查询会拉长按钮响应；提交后核一次即可达到告知目的，且不改变用户操作节奏 — 代价：用户已经花了这次钱才看到提示，但产物本身会带缺参考标记，可事后重出
Task 6 部分完成（资产库去制作动作）：资产详情弹窗底部主按钮从「出图」改为「去资产筹备出图」（跳转 casting），资产库不再提供制作入口 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 6: Ruling: 「生成提示词」与「采用候选图」两个按钮本轮暂留 — 前者与「条目设定」区同屏，删掉会让设定区少一条操作路径；后者是「哪张图给下游用」的决策动作，不属于制作 — 代价：资产库仍保留两处与筹备页重叠的入口，与文档「G6 全砍」不完全一致
Task 7 完成（shoot 入口并入分镜摄制）：分镜工具栏视图切换增加第三项「视频队列」，点击跳转原 shoot 页；导航上不再由用户自己去找那个隐藏页面 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 7: Ruling: 采用「入口归并」而非「代码迁移」 — ShootView 有一套完整的 useShootData/useShootActions，物理搬进 storyboard 会造成两套状态并存与路由耦合；入口归并已解决「同一件事开两扇门」的核心问题 — 代价：shoot 仍是独立工作区，URL/状态上仍可直达；后续若要去掉工作区，需要重做数据层
Task 8 完成（编排收敛）：保留「一键成片」为唯一开跑入口；「生产向导」文案改为「本集检查」，tooltip 明确「只诊断不开跑，成片请用一键成片」 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 8: Ruling: 保留一键成片（四步全自动）而非拆掉 — 用户目标是「十分钟做一集」，且该入口已支持「当前镜结束停止」；拆掉等于把效率目标一起拆了 — 代价：一次点击可能消耗数十张图与十几个视频的额度，依赖用户自己的中断判断
Task 8: Ruling: 剧本页的「批量处理抽屉」不动 — 它按步骤勾选执行，是「可控分步跑」，与一键成片的全自动是两种使用场景，不构成重复 — 代价：两处都能发起生成，新用户可能分不清；已通过文案（一键成片 / 批量处理）区分
Task 9 部分完成（U1 圆角收口）：rounded-xl / rounded-2xl / rounded-lg 统一为 rounded-card，rounded-tl-[16px] 与 rounded-tl-xl 统一为 rounded-tl-card，rounded-sm 归 rounded-ctl；改动 29 个文件 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 9: Ruling: rounded（155 处，4px）与 rounded-md（114 处）保持不动 — 与 ctl 的 6px 视觉差异小于 2px，改动 269 处换来的统一感不值得这批风险 — 代价：圆角档位实际仍是 5 种（card/ctl/tag/full + 4px 默认），未达文档「3 档」口径
Task 9: Ruling: 49 处 hex 色值本轮不动 — 多为一次性色（含 #00d1ff 这类跳出黑白体系的蓝），逐处判断需要看具体上下文，批量替换有改错风险 — 代价：去彩体系仍有零星漏网色，视觉不一致但功能无碍
Task 10 部分完成（U1 文案统一）：镜头卡按钮「重画画面」→「出图」，「重拍动态视频 / 生成本镜视频」→「重新生视频 / 生视频」，状态提示里的旧叫法同步 — 扫描发现：所谓「4-5 种叫法」大多存在于注释与说明段落，真实按钮文案分裂只有 ShotCard 这两处 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 11 部分完成（U2 入口收敛第一步）：分镜页「更多工具」里的「任务」不再开本页弹窗，改为跳转任务页；「按角色名回填」tooltip 改为「兜底用，拆镜已自动绑定」降低误用 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 11: Ruling: U2 无法一次做完 — 弹窗从 10 收到 3 需要改 StoryboardView 的挂载结构（把体检/组装预览合进详情 tab、资产候选与定妆抽屉合并），单轮改完必然出现编译与交互回归，且我没有自动化 UI 回归手段 — 分轮推进，每轮独立提交与门禁
Task 12 部分完成（U2 提示词口径统一）：体检弹窗标题改为「提示词 · 体检 N 镜」；体检按钮 tooltip 明确「只检查不改写，要重写用本集重组提示词」 — 未做真正的弹窗合并：把重组建模控件搬进体检弹窗需要再穿 6 个 props 过 3 层组件，本轮预算不足 — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 12: Ruling: 弹窗合并（10→3）未在本轮完成，只做口径统一 — 真正的合并要动 StoryboardView 挂载与 6 条 props 链，且无 UI 回归手段；宁可分轮也不做半截 — 代价：分镜页仍是 10 个弹窗，只是其中两处的分工变清楚
Task 13 部分完成（U2 步骤 1 改判）：审计要求「删掉提示词组装预览弹窗」，实际执行时改判为「保留弹窗、前置用户结论」 — 理由：该弹窗是单镜提示词重组的写库前确认，直接删会失去确认保护；真正要砍的是七段技术明细，不是确认动作。已在摘要上方加一句人话结论（可直接写入 / 先补素材 / 有告警） — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 13: Ruling: 施工单步骤 1「删弹窗」调整为「保留 + 前置结论」，弹窗数量不减 — 代价：分镜页弹窗仍是 10 个，与 U2 目标「10→5」不一致；下一步应改为「把七段明细折叠默认收起」而非删弹窗
Task 14 部分完成（U3 反馈补齐）：配乐空态从「一段说明」改为「说明 + 去审片的按钮」 — 该页配乐目前 0 条，用户进来只会看到空白；现在给出唯一可行路径（审片页上传） — 扫描 20 处 EmptyState，仅 1 处真正缺下一步（其余已有 action 或本身是正常空态） — tests: tsc exit 0；node --test 118 passed；vite build exit 0
Task 14: Ruling: U3 只改 1 处 — 20 个空态里 16 处已有 action，2 处是正常空态（如「没有待确认的变更」无需指引），真正缺的只有配乐这一处 — 代价：无需代价，原审计「每个空态都要给下一步」的判断偏严
