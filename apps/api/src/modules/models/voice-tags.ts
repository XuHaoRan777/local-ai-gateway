import { chinese31, english31, international31, plus31 } from '@gateway/contracts/qwen-voices.ts';

// 2026-12-21 核对百炼各表的语种、特质或描述。只在命中当下型号及地域的系统清单后查表。
// https://help.aliyun.com/zh/model-studio/qwen-tts-voice-list （非实时 qwen3-tts-flash）
// https://help.aliyun.com/zh/model-studio/omni-voice-list （按系列分列）
const nine = '英语 法语 德语 俄语 意大利语 西班牙语 葡萄牙语 日语 韩语'.split(' ');
const omniLanguages = [
  ...nine,
  ...'泰语 印尼语 阿拉伯语 越南语 土耳其语 芬兰语 波兰语 印地语 荷兰语 捷克语 乌尔都语 他加禄语 瑞典语 丹麦语 希伯来语 冰岛语 马来语 挪威语 波斯语'.split(
    ' ',
  ),
];
const dialect = new Map(
  Object.entries({
    Jada: '上海话',
    Dylan: '北京话',
    Li: '南京话',
    Marcus: '陕西话',
    Roy: '闽南语',
    Peter: '天津话',
    Sunny: '四川话',
    Eric: '四川话',
    Rocky: '粤语',
    Kiki: '粤语',
    'Joseph Chen': '闽南语',
  }),
);
const common = {
  Cherry: '阳光 亲切 自然',
  Serena: '温柔',
  Ethan: '阳光 温暖',
  Maia: '知性 温柔',
  Momo: '搞怪',
  Katerina: '御姐',
  Jennifer: '电影感',
  Ryan: '戏剧感',
  Sunny: '甜美',
  Kiki: '甜美',
  Rocky: '幽默',
  Roy: '幽默 活泼',
  Sohee: '温柔 开朗',
  Emilien: '浪漫',
  Andre: '磁性 自然 沉稳',
  Sonrisa: '热情 开朗',
  Bodega: '热情',
  Dolce: '慵懒',
};
const live = new Map(
  Object.entries({
    ...common,
    Tina: '甜美 温暖',
    'Liora Mira': '温柔',
    Mia: '细腻 治愈',
    'Theo Calm': '治愈',
    Angel: '甜美',
    Joyner: '幽默 夸张',
    Mione: '成熟 知性',
    Harvey: '低沉 温和',
    longanlingxin: '温暖',
  }),
);
const classic = new Map(
  Object.entries({
    ...common,
    'Eldric Sage': '沉稳 睿智',
    Mia: '温顺',
    Chelsie: '二次元',
    Vivian: '可爱',
    Moon: '率性',
    Mochi: '童真',
    Bellona: '洪亮',
    Vincent: '沙哑',
    Neil: '播报',
    Arthur: '质朴',
    Nini: '软糯',
    Seren: '温和 舒缓',
    Pip: '调皮 童真',
    Stella: '甜美',
  }),
);

// https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list
const english30 = new Map(
  Object.entries({
    loongmary: '温暖 英式',
    'loongeva_v3.6': '美式',
    loongjohn: '沉稳 亲切 美式',
  }),
);
const audio30 = new Map(
  Object.entries({
    longanlingxin: '温暖',
    longanlufeng: '明亮 开朗',
    longanfengyue: '自然 亲切',
    longanyuanfei: '高傲',
    longanlingxi: '可爱 甜美',
    longanxiaoxin: '亲切 活泼',
    'longjielidou_v3.6': '童真',
    'longpaopao_v3.6': '软糯 可爱',
    'longhuohuo_v3.6': '调皮',
  }),
);
const flash = new Map(
  Object.entries({
    yuxiaoyun: '元气 亲切 自然',
    qiaoxiaojiao: '俏丽 可爱',
    xiaxiaochen: '元气 明亮',
    anmingyuan: '清亮 自然',
    wenhuaiqing: '清亮 柔和',
    anxiaolan: '清甜 纯净',
    xieshurou: '柔和 自然 知性',
    baiqinglan: '明亮 清纯',
    xuyuyuan: '知性 成熟',
    anruorou: '气声 知性',
    wenhuaizhi: '稳重 成熟',
    xiaoxingzhi: '端庄',
    guyunshu: '成熟 稳重',
    huozhuoshi: '清亮',
    yeqinghe: '亲切 温柔',
    yunhuanhuan: '热情',
    xuxiaoqiao: '自然 俏皮',
    baianran: '低沉 浑厚',
    xuyanchu: '沉稳 磁性',
    yezhiqing: '轻快 自然',
    anyuqing: '甜美',
    linxiaoling: '甜美',
    longfeifei: '甜美',
    longjing: '沉稳',
    longqiang: '浪漫',
    longyan: '温暖 自然 亲切',
    longxiaobai: '磁性',
    longyue: '温暖 磁性',
    longcheng: '磁性',
    longlaotie: '直率',
    longshao: '元气',
    longshu: '沉稳 磁性',
    longze: '温暖 元气 自然',
    longhao: '忧郁',
    longjin: '优雅',
    longnan: '睿智',
    longshuo: '干练',
    longtian: '磁性',
    longxiaocheng: '磁性 低音',
    longke: '童真',
    loongbella: '干练 磁性 知性',
    longanyuanfei: '高傲',
    longjielidou: '童真',
    longanlingxi: '可爱 甜美',
    longhuohuo: '调皮',
    longyingtao: '温柔',
    longanya: '高雅',
    longwan: '细腻',
    longxing: '温婉',
    longhua: '元气 甜美',
    longhan: '温暖',
    longanzhi: '睿智',
    longanyang: '阳光',
    longniuniu: '阳光 童真',
    longshanshan: '戏剧感 童真',
    loongstella: '利落',
    longyuan: '温暖 治愈',
    longsanshu: '沉稳',
    longanli: '利落',
    longanwen: '优雅 知性',
    longanlang: '利落',
    longxiaoxia: '沉稳',
  }),
);
const multi =
  '普通话 英语 上海话 粤语 东北话 重庆话 陕西话 云南话 宁波话 甘肃话 日语 韩语 法语 德语 葡萄牙语 意大利语 越南语 印尼语'.split(
    ' ',
  );
// 65 项的语种列逐一核对后复用已有翻译。仅在这份明确列出语种的表内取值。
const international = new Map(
  Object.entries(international31).map(([id, label]) => [id, label.split(' · ')[1]]),
);
function tags(languages: string[], style?: string) {
  return { languages, styles: style?.split(' ') ?? [] };
}
export function voiceTags(kind: 'speech' | 'realtime', model: string, id: string) {
  if (kind === 'realtime') {
    const legacy = model === 'qwen3-omni-flash-realtime-2025-09-15';
    return tags(
      [dialect.get(id) ?? (legacy ? '中文' : '普通话'), ...(legacy ? nine : omniLanguages)],
      live.get(id),
    );
  }
  switch (model) {
    case 'qwen3-tts-flash':
      return tags([dialect.get(id) ?? '普通话', ...nine], classic.get(id));
    case 'qwen-audio-3.0-tts-plus':
    case 'qwen-audio-3.0-tts-flash':
      return english30.has(id)
        ? tags(['英语'], english30.get(id))
        : tags(['普通话', '英语'], audio30.get(id));
    case 'qwen-audio-3.1-tts-flash': {
      if (Object.hasOwn(plus31, id)) return tags(multi);
      if (Object.hasOwn(english31, id))
        return tags(
          ['英语'],
          ['Emily_v3.1', 'Luna_v3.1', 'Eric_v3.1', 'Luca_v3.1'].includes(id) ? '英式' : '美式',
        );
      const language = international.get(id);
      if (language) return tags([language]);
      const languages =
        id === 'loongbella_v3.1'
          ? ['普通话', '英语']
          : Object.hasOwn(chinese31, id)
            ? ['普通话']
            : [];
      return tags(languages, flash.get(id.replace(/_v3\.1$/, '')));
    }
    default:
      return tags([]);
  }
}
