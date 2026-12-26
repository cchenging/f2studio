/** 一句灵感卡：标题 + 梗概 + 钩子（「就用这个」会把 title 回填进输入框） */
export interface Idea {
  title: string;
  synopsis: string;
  hook: string;
}

/** 左侧题材 chip（9 个） */
export const GENRES = ["恋爱", "悬疑", "复仇", "玄幻", "都市", "校园", "古装", "科幻", "逆袭"] as const;

export type Genre = (typeof GENRES)[number];

/** 按题材预置的灵感池；未选题材时从全池随机兜底 */
export const IDEA_POOL: Record<Genre, Idea[]> = {
  恋爱: [
    {
      title: "闪婚老公是顶流",
      synopsis: "为替家里还债，她和只见过一面的男人领了证，第二天才发现对方是全网追着喊老公的顶流。",
      hook: "结婚证刚晒出，经纪人电话就打来了：全网都在找你老公的隐婚对象。",
    },
    {
      title: "暗恋的第七年",
      synopsis: "她把喜欢写成一本没人看的小说，直到签约那天发现甲方就是书里那个男主角。",
      hook: "他翻到最后一页，抬头问：这个男主，写的是我吧？",
    },
  ],
  悬疑: [
    {
      title: "第三次报警",
      synopsis: "她第三次到派出所报同一个失踪案，值班民警换了三张脸，笔录却一字不差。",
      hook: "监控里她确实来过三次，可系统显示：这个女人半年前就死了。",
    },
    {
      title: "十四楼的空房",
      synopsis: "整栋楼只有十四楼那户从不开灯，可每晚十二点，电梯都会在那里停一次。",
      hook: "他搬进去第一晚就明白了：停的不只是电梯，还有他自己的心跳。",
    },
  ],
  复仇: [
    {
      title: "归来仍是替身",
      synopsis: "被顶替身份赶出家门的第七年，她带着一纸专利回到这座城市，站在了曾经那间办公室门口。",
      hook: "父亲认出她的第一句话不是道歉，是问她手里那份专利值多少钱。",
    },
    {
      title: "她把账本寄给了对手",
      synopsis: "被合伙人踢出公司那天，她笑着签完字，转身把三年攒下的第二本账寄给了对方最大的竞争对手。",
      hook: "签字笔还没放下，对方手机就响了：你的新股东，是她。",
    },
  ],
  玄幻: [
    {
      title: "我在修真界送外卖",
      synopsis: "穿到修真界第一年，他靠准时送达在各大宗门混成了传说。",
      hook: "魔尊点了三十七单，最后一单备注：送餐人留下当徒弟。",
    },
    {
      title: "废柴灵根逆袭录",
      synopsis: "全宗公认的废灵根，在觉醒测试那天把试灵石烧成了灰。",
      hook: "长老盯着灰烬说了三个字：再来一次。",
    },
  ],
  都市: [
    {
      title: "凌晨三点的便利店",
      synopsis: "一间开了十七年的深夜便利店，收留了这座城市所有不敢回家的人。",
      hook: "凌晨三点进门的那位客人，第二天上了财经版头条。",
    },
    {
      title: "我靠修手机成了首富",
      synopsis: "他修的不是手机，是手机主人藏不住的那点秘密。",
      hook: "第三千台手机里，躺着一条指名给他的语音。",
    },
  ],
  校园: [
    {
      title: "最后一排的转校生",
      synopsis: "开学第一天，他坐到了那个空了半年的座位，桌肚里还留着上一个主人的试卷。",
      hook: "试卷姓名栏写着他的名字，日期是三年前。",
    },
    {
      title: "高考前一百天",
      synopsis: "全班倒数第一开始每天第一个到教室，只有班长知道他在等谁。",
      hook: "黑板角落的倒计时，某天被人偷偷改成了正数。",
    },
  ],
  古装: [
    {
      title: "仵作娘子不好惹",
      synopsis: "县城新来的仵作是个姑娘，第一次验尸就把县令的结案文书推翻了。",
      hook: "她指着尸体说：他不是淹死的，是被人先杀了再放进水里。",
    },
    {
      title: "冷宫里的账房先生",
      synopsis: "被打入冷宫的废后，靠一本账册把六宫的开支算得明明白白。",
      hook: "皇帝翻到最后一页，看见了自己的私库。",
    },
  ],
  科幻: [
    {
      title: "记忆回收站",
      synopsis: "这家公司专门回收人们不想要的记忆，直到有人在废弃记忆里发现了自己的脸。",
      hook: "系统提示：该段记忆的原始持有者，已于今日死亡。",
    },
    {
      title: "第七次重启",
      synopsis: "城市每天六点重置一次，只有他记得前面六次都发生了什么。",
      hook: "第七次醒来，他发现街角那家店，终于换了招牌。",
    },
  ],
  逆袭: [
    {
      title: "扫地僧是我爸",
      synopsis: "公司茶水间那个总在拖地的老人，被裁员的第二天成了最大股东。",
      hook: "他递过来一张卡：儿子，这层楼我买了。",
    },
    {
      title: "被开除的第 30 天",
      synopsis: "被大厂优化的第三十天，他在出租屋里做出了一款让老东家来谈收购的产品。",
      hook: "谈判桌上，对方开价三个亿，他笑着说：我要你们的道歉。",
    },
  ],
};

/** 全池扁平化：题材未选时的随机兜底来源 */
export const ALL_IDEAS: Idea[] = GENRES.flatMap((g) => IDEA_POOL[g]);

/** 随机抽一条灵感（同一条不会连续抽到） */
export function pickIdea(genre: Genre | "", lastTitle?: string): Idea {
  const pool = genre ? IDEA_POOL[genre] : ALL_IDEAS;
  if (pool.length === 0) return ALL_IDEAS[0];
  if (pool.length === 1) return pool[0];
  const others = pool.filter((i) => i.title !== lastTitle);
  const bag = others.length > 0 ? others : pool;
  return bag[Math.floor(Math.random() * bag.length)];
}
