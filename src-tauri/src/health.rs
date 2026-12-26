//! 体检词表（后端侧 · 与前端 `src/lib/health/tokens.ts` 同一张表）。
//!
//! 规矩（D-04 / §7.1）：**用户可见的素材状态只用这 6 个词**，每个词配一个修复动作。
//! 后端也会产出用户可见文案（例如合成被草案静帧堵住时的那句错误），
//! 所以后端也必须从这张表取词，不许自己写「草案（参考待绑定）」这类同义黑话。
//!
//! 两边一致性由测试锁住：本文件的 `WORDS` 与前端 `HEALTH_WORD_LIST` 必须逐字相同。

/// 缺角色绑定：镜头没绑定角色，跨镜一致性无法判定
pub const WORD_UNBOUND: &str = "缺角色绑定";
/// 缺参考图：角色还没选参考图（依据已采用的参考图，不看候选图）
pub const WORD_NO_REF: &str = "缺参考图";
/// 图为草案：出图时没有参考图，这张静帧不进合成
pub const WORD_DRAFT_IMAGE: &str = "图为草案";
/// 图已过期：正文改过，静帧还是旧正文出的
pub const WORD_STALE_IMAGE: &str = "图已过期";
/// 缺视频：这一镜还没有视频，合成时只能用静帧补时长
pub const WORD_NO_VIDEO: &str = "缺视频";
/// 缺音色：有台词但还没有配音
pub const WORD_NO_VOICE: &str = "缺音色";

/// 全站唯一的 6 个状态词，顺序即展示顺序（越靠前越该先修）
pub const WORDS: [&str; 6] = [
    WORD_UNBOUND,
    WORD_NO_REF,
    WORD_DRAFT_IMAGE,
    WORD_STALE_IMAGE,
    WORD_NO_VIDEO,
    WORD_NO_VOICE,
];

/// 禁用同义词（历史黑话）：用户可见文案里出现即算回归，由测试与文档扫描共同拦住
pub const BANNED: [&str; 7] = [
    "草稿图",
    "草案静帧",
    "草案图",
    "缺定妆",
    "提示词过期",
    "缺配音",
    "参考待绑定",
];

/// 文案里是否含禁用同义词
pub fn has_banned_word(text: &str) -> bool {
    BANNED.iter().any(|w| text.contains(w))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_are_six_and_unique() {
        assert_eq!(WORDS.len(), 6);
        let mut copy = WORDS.to_vec();
        copy.sort_unstable();
        copy.dedup();
        assert_eq!(copy.len(), 6, "6 个状态词不许重名");
    }

    #[test]
    fn words_do_not_collide_with_banned() {
        for w in WORDS {
            assert!(!BANNED.contains(&w), "状态词 {w} 自己进了禁用表");
            assert!(!has_banned_word(w), "状态词 {w} 命中禁用词");
        }
    }

    #[test]
    fn banned_detector_catches_legacy_wording() {
        assert!(has_banned_word("本集可用素材全是草案（参考待绑定）：第 3 镜"));
        assert!(has_banned_word("缺定妆"));
        assert!(!has_banned_word(format!("本集可用素材全是{WORD_DRAFT_IMAGE}：第 3 镜").as_str()));
    }
}