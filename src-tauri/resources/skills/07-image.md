---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: c04373de377939f328909d8ee796ca5e_6eb3e4d2f2ed11f1837252540072b1e8
    ReservedCode1: oaeSWdLOAhfUMhQ/nx2MhPOT4p16tXbZiAAFYUWKl6ylCbJP0Mkkv30XM/EBr1JL7F0ffM39Jafzkpik10VGJLEZ1qW9S+KE8GNqIW8zes7/VGbBlqIwu5ileISXssHVykQPcEh+aM3MiT6NwkfCA8vdzNPAHGeD9Z9ogL5b1ZJu5nALNg8wfDmNi8w=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: c04373de377939f328909d8ee796ca5e_6eb3e4d2f2ed11f1837252540072b1e8
    ReservedCode2: oaeSWdLOAhfUMhQ/nx2MhPOT4p16tXbZiAAFYUWKl6ylCbJP0Mkkv30XM/EBr1JL7F0ffM39Jafzkpik10VGJLEZ1qW9S+KE8GNqIW8zes7/VGbBlqIwu5ileISXssHVykQPcEh+aM3MiT6NwkfCA8vdzNPAHGeD9Z9ogL5b1ZJu5nALNg8wfDmNi8w=
---

# 阶段：出图提示词

## 目标
产出可直接投喂图像模型的提示词，保证同一角色跨镜不换脸、同一服装跨镜不换色。

## 方法
1. **结构固定七段**：主体（谁）+ 锁定词（外观固定短语，原字复制）+ 造型状态（本镜穿着与伤势）+ 场景陈设（可见的固定物件）+ 景别与构图（竖屏 9:16、主体居中偏上）+ 光位（主光方向、冷暖、明暗比）+ 画风与画质（统一风格词，全集一致）。
2. **锁定词不改写（P1）**：上色、版型、材质、标志性细节逐字保留，任何同义替换都会导致穿帮。
3. **设定图优先**：重要角色先出三视图/正面半身设定图，后续镜头统一挂该图做参考，不再纯文生图。
4. **负面约束按需加**：人物多余手指、字幕叠字、水印、多余路人是竖屏实拍感的大敌，按画面风险逐条写，不机械堆砌。
5. **画内文字要精确**：需要看清的字（招牌、单据、屏幕）必须写明具体字样、语种、所在物体表面与位置。

## 就绪判据（生成的是正式图还是草案）

1. **画风前缀在**：项目画风词为空时，提示词开头就缺统一画风，等于让风格随通道漂移——先补风格再出图。
2. **参考集来自定妆照**：本镜角色的参考图只取"已采用的定妆照"；无定妆照时系统会回退首张照片并记原因，此时结果只能标「参考待绑定」草案，不进合成。
3. **不许用文字替代参考**：不写"参考某张图""同上一条那样"，也不许把"长得像 XX"当一致性手段；一致性只能靠锁定词原句 + 定妆照。
4. **草案要显式标注**：出的是草案就在结果里说清"参考待绑定"，不能当正式图交付。

## 输出
每个镜头一段可复制的提示词正文，纯提示词，按通用铁律 P4 写（不夹参考图路径、规则编号、返工备注）。语种保持全集统一。
*（内容由AI生成，仅供参考）*
