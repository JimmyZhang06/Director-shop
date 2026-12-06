const images = '/examples/products/';

export const shopExamples = {
  online: {
    channel: '夜间带货 · 线上下单',
    product: {
      name: '磁吸感应小夜灯', category: '家居照明', price: '39.90',
      description: '晚间带货示例。面向夜里起身、想在床边或走廊补一盏低位照明的顾客。',
      selling_points: ['低位暖光照明', '磁吸灯体可取下充电', 'USB-C 充电'],
      specifications: {灯体长度: '约 12 cm', 光色: '暖光', 包装内容: '灯体 × 1、安装片 × 1'},
      prohibited_claims: ['无实测时勿承诺感应距离、点亮范围或续航', '未核对墙面材质时勿承诺可粘所有墙面'],
    },
    media: [
      {src: images + 'night-light-in-use.webp', label: '床边点亮效果示意'},
      {src: images + 'night-light-product.webp', label: '灯体、接口与安装片示意'},
    ],
    requirements: [
      {type: '商品原图', description: '补齐真实商品的正面、侧面和包装清单，核对外观与发货内容。'},
      {type: '待补实拍', description: '固定同一机位拍人靠近、灯点亮和取下灯体。保留真实亮度和响应过程。'},
      {type: '经营图文', description: '核对价格、适用安装面、是否随附充电线，以商品页当期信息为准。'},
    ],
    reference: {
      title: '半夜起身，脚边有一束光', duration: 16,
      shots: [
        {start: 0, end: 2, role: '开场钩子', title: '先拍夜里看不清的脚边', media: 0, source: 'AI 氛围示意',
          observation: '低机位对准床边地面，背景保持暗，暖色光集中在脚边。',
          adaptation: '留半拍安静后切商品实拍。开场只交代场景，具体亮度交给实拍。'},
        {start: 2, end: 6, role: '商品露出', title: '让观众看清是什么灯', media: 1, source: '待补商品原图',
          observation: '示意构图将灯体和安装片放在同一画面，接口清楚可见。',
          adaptation: '换成实际发货款原图或近拍，字幕只留商品名和已核对规格。'},
        {start: 6, end: 12, role: '购买证据', title: '实测贴装、靠近、点亮', source: '待补实拍',
          observation: '此段安排同机位演示，实拍完成后再核对光线和触发过程。',
          adaptation: '一镜拍贴装，一镜拍靠近和亮灯。测试条件写在字幕里。'},
        {start: 12, end: 16, role: '行动引导', title: '请观众点商品卡看尺寸', media: 1, source: '待确认图文',
          observation: '结尾预留字幕位置，安装片、接口和灯体同框。',
          adaptation: '用当期商品页信息解释尺寸和包装，留足一拍给商品卡。'},
      ],
      takeaway: '先给一个夜间使用场景，让商品尽快露出，再用真机演示回答买前问题。',
    },
    report: {
      versions: [
        {label: 'V1 · 第 9 秒讲安装', views: 12400, completed: 3968, clicks: 372, productVisits: 339, paid: 31, refunded: 4},
        {label: 'V2 · 第 3 秒讲安装', views: 12100, completed: 4235, clicks: 424, productVisits: 392, paid: 46, refunded: 3},
      ],
      comments: [
        {topic: '怎么安装', mentions: 14, quotes: ['木柜也能装吗？', '撕下来会留胶吗？']},
        {topic: '充电和包装', mentions: 8, quotes: ['用什么线充？', '安装片和线都会带吗？']},
        {topic: '光线有多亮', mentions: 3, quotes: ['放在床边会不会刺眼？']},
      ],
      finding: '这一组只有整条视频的汇总数据。安装说明提前后，商品点击率和支付转化同时上升，可以继续验证这个拍法。',
      next: '用真实木柜拍一次安装和拆卸',
      change: '把贴装近景放在第 3 秒，只改这一处。商品、价格和投放条件尽量一致。',
      metric: '对比商品点击率与商品页支付转化，同时观察退款率。',
    },
  },
  offline: {
    channel: '线下商品店 · 到店引流',
    product: {
      name: '橙香冷萃', category: '校园咖啡店新品', price: '18.00',
      description: '校园独立咖啡店示例。邀请从北门经过的同学在午休时到店试喝或外带。',
      selling_points: ['橙皮清香，冷萃基底', '展示杯型、冰块与饮品真实颜色', '支持外带'],
      specifications: {示例容量: '约 350 mL', '建议到店时段': '午休 11:30–14:00', '路线素材': '北门前往店铺的原片待补'},
      prohibited_claims: ['未经核对勿承诺无糖、现货、优惠或等候时长', '门头、地址和路线以店主当次核对为准'],
    },
    media: [{src: images + 'orange-cold-brew.webp', label: '橙香冷萃杯型与颜色示意'}],
    requirements: [
      {type: '商品原图', description: '补齐杯身正面、橙皮与冰块细节，核对颜色、配料和杯型。'},
      {type: '待补实拍', description: '从真实北门拍到店铺门头，再补一段从柜台取餐的镜头。'},
      {type: '经营图文', description: '核对店名、地址、午休营业时段和团购核销规则。'},
    ],
    reference: {
      title: '这杯，先听一声', duration: 18,
      shots: [
        {start: 0, end: 2, role: '声音钩子', title: '先听到冰块落杯', source: 'AI 创意方案',
          observation: '方案预留清脆落冰声和近景，背景保持简单。',
          adaptation: '保留现场声。想让新品更早被认出，可以将商品原图提前一秒。'},
        {start: 2, end: 6, role: '商品露出', title: '露出橙香冷萃', media: 0, source: '待补商品原图',
          observation: '示意图重点呈现透明杯、橙皮、冰块和冷萃颜色。',
          adaptation: '换成这家店的实际商品照，轻推画面，以短字幕标明新品名称。'},
        {start: 6, end: 12, role: '上新理由', title: '给想试喝的人一个理由', media: 0, source: '待确认图文',
          observation: '分镜安排杯身继续留在画面中，给新品风味文字留位置。',
          adaptation: '拍真实饮品，文案只写店主核对过的风味和配料。'},
        {start: 12, end: 18, role: '到店指引', title: '说清午休去哪儿买', source: '待补门头或路线',
          observation: '尾段留给店名、门店页和午休时段。涉及路线时需要店主原片。',
          adaptation: '请店主补拍「北门 → 门头 → 取餐台」，也可先用核对过的文字地址。'},
      ],
      takeaway: '沿用声音钩子与商品露出的节奏，最后留出足够时间交代到店理由和路线。',
    },
    report: {
      versions: [
        {label: 'V1 · 口播店名', views: 8500, completed: 2975, visits: 255, clicks: 68, purchased: 23, redeemed: 16,
          retention: [100, 88, 73, 62, 54, 47, 35]},
        {label: 'V2 · 结尾加路线卡', views: 8320, completed: 3162, visits: 333, clicks: 98, purchased: 37, redeemed: 24,
          retention: [100, 89, 74, 63, 56, 49, 38]},
      ],
      comments: [
        {topic: '从哪儿来', mentions: 11, quotes: ['从学校北门过去要走多久？', '哪一侧能看到门头？']},
        {topic: '午休能否外带', mentions: 7, quotes: ['午休能外带吗？', '团购券几点能用？']},
        {topic: '新品口味', mentions: 3, quotes: ['这杯会很甜吗？']},
      ],
      finding: '两版在 12–18 秒的到店引导段仍有流失。加路线卡的版本门店页访问更多，目前无法归因到某一个镜头。',
      next: '从北门走到取餐台',
      change: '新一条用同一商品和午休时段，把尾段路线卡换成真实步行镜头。',
      metric: '比较门店页访问和团购点击。有同一统计口径和可靠关联时，再看购买和核销。',
    },
  },
};
