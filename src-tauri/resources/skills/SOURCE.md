# 技能包来源与许可

本目录的阶段技能文本，由以下开源项目的方法论蒸馏改写而来：

- 项目：zenstory-ai/drama-skills
- 地址：https://github.com/zenstory-ai/drama-skills
- 许可：MIT License
- 原项目结构：12 个技能（原著分析 / 开发 / 写作 / 分镜 / 资产 / 图片提示词 / 视频提示词 / 生产 / 剪辑 / 审查 / 拆解 / 总控）+ references 规则库

## 蒸馏原则
1. 只保留与 F2Studio 九阶段流水线（选题 → 设定 → 分集大纲 → 单集大纲 → 剧本 → 分镜 → 资产 → 出图 → 生视频 → 合成）直接相关的创作方法与防漂移规则。
2. 去掉原项目的文件目录约定、Markdown 文档编号体系（CON-/VID-/SHOT- 等）、Python 脚本调用说明，改写成单阶段可直接注入 system prompt 的短提示。
3. 保留 F2Studio 既有输出契约（JSON 字段、竖线分隔、编号节拍、剧本格式），技能只增强质量，不改契约。

## 其他参考
- Toonflow（HBAI-Ltd/Toonflow-app）：开源漫剧创作平台，三层 Agent 与无限画布思路
- manju-laoli-skill（lixiaoxiao9888-create/manju-laoli-skill）：总控 + 10 子技能的资产锁定与七段式提示词封装
- moyin-creator：角色圣经 + 提示词三层融合（动作 + 镜头语言 + 对白）
