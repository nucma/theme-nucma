/**
 * 学校字典（**数据模块**，不是界面文案，所以中文集中在这里，并整块标记 i18n-ignore）。
 *
 * 为什么要有这个文件：
 * 关系网的三层数据源里，第三层「本地结构关系」原来只会算「同校 / 同组」。而联盟成员的
 * 学校几乎两两不同、分组又多半为空 ⇒ 这一层恒为 0 条边，星图就一条线都没有。
 * 但《成员关系网-关系规范》的验收清单第 7 条要求：AI 不可用时仍显示 P1（结构）+ P2（地缘），
 * 不能空白。P2「同区县」需要学校字典（规范 §3：区县来自学校字典，缺字段就不参与 P2）。
 *
 * 收录口径（宁可少画一条线，也不猜）：
 * - 每条必须有 `src`：官网 / 政府公开文件 / 官方公众号，能对着核；
 * - 拿不到依据的学校**不收**，它在星图上就不参与地缘与圈层判定；
 * - 结构关系（集团校 / 云校班 / 托管）额外要求主办校与承办校都写进字典，且 `group.host`
 *   是主办校的规范名；主办校不是联盟成员时**不成边**（规范 §2.6），只出档案标签。
 *
 * 维护：新增学校照抄一条，`src` 写清标题与年份；改区县等同于改事实，必须重新核对。
 */

/* i18n-ignore-start */
var ENTRIES = [
  {
    name: '重庆市第八中学校',
    alias: ['重庆八中', '八中', '重庆市第八中学'],
    district: '沙坪坝区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '市教委直属',
    circles: ['七龙珠'],
    src: '《成员关系网-关系规范》§六 学校字典（沙坪坝区 / 市教委直属 / 七龙珠）',
  },
  {
    name: '重庆市南开中学',
    alias: ['重庆市南开中学校', '南开中学', '南开', '重庆南开中学'],
    district: '沙坪坝区',
    city: '重庆市',
    province: '重庆市',
    stage: '高中',
    type: '公办',
    authority: '市教委直属',
    circles: ['七龙珠'],
    src: '重庆南开中学官网《重庆南开等你来》（一校四点）；地址：沙坪坝区沙南街 1 号',
  },
  {
    name: '重庆市南渝中学校',
    alias: ['南渝中学', '南渝'],
    district: '沙坪坝区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '沙坪坝区教委',
    circles: [],
    group: { host: '重庆市南开中学', kind: 'group-school', since: '2018' },
    src: '沙坪坝区政府·区教委《重庆市南渝中学校》（桥北一路 1 号）；南开官网「一校四点」列南渝为集团校',
  },
  {
    name: '重庆市凤鸣山中学',
    alias: ['凤鸣山中学', '凤鸣山', '重庆凤中'],
    district: '沙坪坝区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '沙坪坝区教委',
    circles: [],
    src: '沙坪坝区政府《凤鸣山中学 2026 年部门预算情况说明》（凤天大道 150 号，主管部门沙区教委）',
  },
  {
    name: '重庆一中天星桥中学',
    alias: ['重庆市天星桥中学', '天星桥中学', '天星桥'],
    district: '沙坪坝区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '沙坪坝区教委',
    circles: [],
    group: { host: '重庆市第一中学校', kind: 'group-school', since: '2021' },
    src: '重庆一中公众号《重庆一中教共体·天星桥中学教师招聘公告》（天星桥正街 82 号；2021 挂牌集团校、2025 授牌教共体）',
  },
  {
    name: '重庆一中寄宿学校',
    alias: ['一中寄宿学校', '一中寄宿', '重庆一中寄宿学校渝北校区'],
    district: '两江新区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '',
    circles: [],
    group: { host: '重庆市第一中学校', kind: 'group-school', since: '' },
    src: '重庆一中官网 cqyz.cn「名校联盟」列重庆一中寄宿学校（渝北校区）；地址：两江新区双湖路 266 号',
  },
  {
    name: '重庆皇冠实验中学',
    alias: ['皇冠实验中学', '皇冠实验', '皇冠'],
    district: '两江新区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '',
    circles: [],
    group: { host: '重庆市第一中学校', kind: 'group-school', since: '' },
    src: '重庆一中官网 cqyz.cn「名校联盟」列皇冠实验中学、招生电话单列（皇冠）；地址：两江新区红黄路 99 号',
  },
  {
    name: '重庆市礼嘉中学校',
    alias: ['礼嘉中学', '礼嘉'],
    district: '两江新区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '',
    circles: [],
    src: '地址：两江新区礼嘉街道礼智街 22 号（礼智街 / 金童两个校区）',
  },
  {
    name: '重庆市田家炳中学校',
    alias: ['重庆市田家炳中学', '田家炳中学', '田家炳'],
    district: '九龙坡区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '九龙坡区教委',
    circles: [],
    src: '九龙坡区政府《田家炳中学事业单位法人年度报告》（谢家湾正街 5 号，举办单位九龙坡区教委）；区招生政策表同址',
  },
  {
    name: '重庆市南坪中学校',
    alias: ['南坪中学', '南坪'],
    district: '南岸区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '南岸区教委',
    circles: [],
    src: '地址：南岸区南坪白鹤路 138 号；主管部门南岸区教委（学校词条与地图一致）',
  },
  {
    name: '重庆市双桥中学',
    alias: ['双桥中学', '双桥'],
    district: '大足区',
    city: '重庆市',
    province: '重庆市',
    stage: '完中',
    type: '公办',
    authority: '大足区教委',
    circles: [],
    src: '大足区政府《2026 年义务教育招生入学工作方案》划片含双桥中学；校址双路街道桥中路 9 号',
  },
  {
    name: '重庆市龙水湖育才中学校',
    alias: ['龙水湖育才中学', '龙水湖育才'],
    district: '大足区',
    city: '重庆市',
    province: '重庆市',
    stage: '初中',
    type: '公办',
    authority: '大足区教委',
    circles: [],
    src: '大足区政府《公办义务教育学校》名单（龙水镇高坡村）；2026 招生方案划片玉龙镇、龙水镇高坡村等',
  },
  {
    name: '重庆市大足一中',
    alias: ['重庆市大足第一中学校', '大足一中', '大足第一中学'],
    district: '大足区',
    city: '重庆市',
    province: '重庆市',
    stage: '高中',
    type: '公办',
    authority: '区县教委属',
    circles: [],
    operator: { host: '重庆市巴蜀中学校', kind: 'cloud-class', since: '2019' },
    src: '《成员关系网-关系规范》§六 学校字典（大足区 / 区县教委属 / 承办巴蜀中学云校班）',
  },
  {
    name: '重庆市大足区迪涛学校',
    alias: ['大足迪涛学校', '迪涛学校', '迪涛'],
    district: '大足区',
    city: '重庆市',
    province: '重庆市',
    stage: '',
    type: '',
    authority: '',
    circles: [],
    src: '规范校名自带行政区（重庆市大足区迪涛学校）',
  },
  {
    name: '重庆市酉阳第三中学校',
    alias: ['酉阳第三中学', '酉阳三中'],
    district: '酉阳土家族苗族自治县',
    city: '重庆市',
    province: '重庆市',
    stage: '',
    type: '',
    authority: '',
    circles: [],
    src: '规范校名自带行政区（酉阳第三中学校）',
  },
];
/* i18n-ignore-end */

var INDEX = null;

/** 规范化校名：去空白与分隔符、去「重庆市 / 重庆」前缀、去尾部「学校」二字 */
export function normalize(name) {
  var text = String(name == null ? '' : name).replace(/[\s\u3000·・]/g, '');
  text = text.replace(/^\u91cd\u5e86\u5e02/, '').replace(/^\u91cd\u5e86/, '');
  if (/\u5b66\u6821$/.test(text) && text.length > 4) {
    text = text.slice(0, -2);
  }
  return text;
}

function buildIndex() {
  var map = {};
  for (var i = 0; i < ENTRIES.length; i++) {
    var entry = ENTRIES[i];
    var keys = [entry.name].concat(entry.alias || []);
    for (var k = 0; k < keys.length; k++) {
      if (!keys[k]) {
        continue;
      }
      map[normalize(keys[k])] = entry;
    }
  }
  return map;
}

/**
 * 按校名查字典。先按规范化名精确查，再试「补 / 去 学校二字」两种写法
 * （联盟里同一所学校常被写成「重庆市南开中学」「重庆市南开中学校」两种）。
 * 查不到就返回 null —— 调用方据此跳过，不做模糊匹配（「育才」这类字头会把
 * 龙水湖育才和育才中学混成一所）。
 */
export function schoolOf(name) {
  if (!name) {
    return null;
  }
  if (!INDEX) {
    INDEX = buildIndex();
  }
  var key = normalize(name);
  if (!key) {
    return null;
  }
  if (INDEX[key]) {
    return INDEX[key];
  }
  if (INDEX[key + '\u5b66\u6821']) {
    return INDEX[key + '\u5b66\u6821'];
  }
  if (/\u5b66\u6821$/.test(key) && INDEX[key.slice(0, -2)]) {
    return INDEX[key.slice(0, -2)];
  }
  return null;
}

/** 两所学校共同的圈层（七龙珠 / 市重点 这类民间或官方口径） */
export function sharedCircles(a, b) {
  if (!a || !b || !a.circles || !b.circles) {
    return [];
  }
  var out = [];
  for (var i = 0; i < a.circles.length; i++) {
    if (b.circles.indexOf(a.circles[i]) >= 0) {
      out.push(a.circles[i]);
    }
  }
  return out;
}
