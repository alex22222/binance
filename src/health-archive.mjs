// Transcribed from the seven iKang checkup reports. Compatibility characters in the
// PDF text are normalized to standard Chinese. A missing test is 未查. "high" and
// "watch" follow that report's own abnormal list or reference flag.

export const HEALTH_CONTEXT = Object.freeze({
  sex: "男",
  ageAsOf: "2026-11-07",
  ageYears: 42,
  statedHeightCm: 182,
  targetWeightKg: 80,
  medication: "缬沙坦氨氯地平片",
  lumbar: "腰椎间盘突出",
  coronary: "约 30% 冠状动脉狭窄"
});

export const ARCHIVE_METRIC_ROWS = Object.freeze([
  Object.freeze({ key: "weight", label: "体重", unit: "kg" }),
  Object.freeze({ key: "bmi", label: "体重指数", unit: "BMI" }),
  Object.freeze({ key: "bp", label: "血压", unit: "mmHg" }),
  Object.freeze({ key: "fattyLiver", label: "脂肪肝", unit: "" }),
  Object.freeze({ key: "alt", label: "丙氨酸氨基转移酶", unit: "U/L" }),
  Object.freeze({ key: "ast", label: "天门冬氨酸氨基转移酶", unit: "U/L" }),
  Object.freeze({ key: "ggt", label: "γ-谷氨酰转移酶", unit: "U/L" }),
  Object.freeze({ key: "tc", label: "总胆固醇", unit: "mmol/L" }),
  Object.freeze({ key: "tg", label: "甘油三酯", unit: "mmol/L" }),
  Object.freeze({ key: "ldl", label: "低密度脂蛋白", unit: "mmol/L" })
]);

export const ARCHIVE_IMAGING_ROWS = Object.freeze([
  Object.freeze({ key: "fattyLiver", label: "脂肪肝程度" }),
  Object.freeze({ key: "liverCyst", label: "肝囊肿" }),
  Object.freeze({ key: "kidney", label: "肾脏" }),
  Object.freeze({ key: "prostate", label: "前列腺" }),
  Object.freeze({ key: "thyroid", label: "甲状腺" })
]);

function cell(value, status = "plain", note = "") {
  return Object.freeze({ value: String(value), status, note });
}

function missing(note = "") {
  return cell("未查", "missing", note);
}

const kidneyClear = () => cell("双肾形态大小位置正常");
const echoEven = () => cell("形态正常，回声均匀");
const noCyst = () => cell("未见");
const noFatty = () => cell("未见");
const palpationOnly = () => missing("外科触诊未见明显异常");

function checkup(entry) {
  return Object.freeze({
    ...entry,
    metrics: Object.freeze(entry.metrics),
    imaging: Object.freeze(entry.imaging),
    findings: Object.freeze(entry.findings)
  });
}

export const CHECKUPS = Object.freeze([
  checkup({
    year: 2018,
    date: "2018-08-21",
    examNo: "9320180821081",
    place: "健之维门诊部",
    heightCm: "185.5",
    metrics: {
      weight: cell("85"),
      bmi: cell("24.7", "high"),
      bp: cell("135/85", "watch", "正常高值"),
      fattyLiver: noFatty(),
      alt: cell("80", "high"),
      ast: cell("49", "high"),
      ggt: missing(),
      tc: missing(),
      tg: missing(),
      ldl: missing()
    },
    imaging: {
      fattyLiver: noFatty(),
      liverCyst: noCyst(),
      kidney: kidneyClear(),
      prostate: palpationOnly(),
      thyroid: palpationOnly()
    },
    findings: [
      "超重",
      "血压正常高值（收缩压 120–139 mmHg 和/或舒张压 80–89 mmHg）",
      "丙氨酸氨基转移酶增高",
      "天门冬氨酸氨基转移酶增高",
      "视力减退原因待查"
    ]
  }),
  checkup({
    year: 2019,
    date: "2019-09-22",
    examNo: "9320190922198",
    place: "健之维门诊部",
    heightCm: "184.5",
    metrics: {
      weight: cell("77.3"),
      bmi: cell("22.7"),
      bp: cell("142/87", "high", "增高"),
      fattyLiver: noFatty(),
      alt: cell("40"),
      ast: cell("29"),
      ggt: cell("35"),
      tc: cell("4.91"),
      tg: cell("1.49"),
      ldl: cell("3.20")
    },
    imaging: {
      fattyLiver: noFatty(),
      liverCyst: noCyst(),
      kidney: kidneyClear(),
      prostate: echoEven(),
      thyroid: echoEven()
    },
    findings: [
      "血压增高",
      "视力减退原因待查"
    ]
  }),
  checkup({
    year: 2021,
    date: "2021-01-22",
    examNo: "9320210122076",
    place: "健之维门诊部",
    heightCm: "184",
    metrics: {
      weight: cell("82"),
      bmi: cell("24.2", "high"),
      bp: cell("138/85", "watch", "正常高值"),
      fattyLiver: cell("轻度", "high"),
      alt: cell("40"),
      ast: cell("19"),
      ggt: cell("41"),
      tc: cell("5.49"),
      tg: cell("1.68"),
      ldl: cell("3.60")
    },
    imaging: {
      fattyLiver: cell("轻度", "high"),
      liverCyst: noCyst(),
      kidney: kidneyClear(),
      prostate: echoEven(),
      thyroid: cell("双侧形态正常，回声均匀")
    },
    findings: [
      "超重",
      "血压正常高值（收缩压 120–139 mmHg 和/或舒张压 80–89 mmHg）",
      "B超提示轻度脂肪肝",
      "视力减退原因待查"
    ]
  }),
  checkup({
    year: 2023,
    date: "2023-03-31",
    examNo: "9320230331038",
    place: "健之维门诊部",
    heightCm: "182.5",
    metrics: {
      weight: cell("90.9"),
      bmi: cell("27.3", "high"),
      bp: cell("149/85", "high", "收缩压增高"),
      fattyLiver: cell("轻度", "high"),
      alt: cell("157", "high"),
      ast: cell("62", "high"),
      ggt: cell("120", "high"),
      tc: cell("5.71", "high"),
      tg: cell("2.54", "high"),
      ldl: cell("3.60", "high")
    },
    imaging: {
      fattyLiver: cell("轻度", "high"),
      liverCyst: noCyst(),
      kidney: kidneyClear(),
      prostate: cell("钙化灶", "high"),
      thyroid: cell("双侧回声尚均匀")
    },
    findings: [
      "血压增高",
      "体重指数增高",
      "肝功能多项转氨酶异常（γ-谷氨酰转移酶增高；丙氨酸氨基转移酶增高；天门冬氨酸氨基转移酶增高）",
      "低密度脂蛋白胆固醇增高；总胆固醇增高；甘油三酯增高",
      "轻度脂肪肝",
      "前列腺钙化灶",
      "视力减退原因待查"
    ]
  }),
  checkup({
    year: 2024,
    date: "2024-03-28",
    examNo: "5520240328073",
    place: "外之滩门诊部",
    heightCm: "184.0",
    metrics: {
      weight: cell("93.9"),
      bmi: cell("27.7", "high"),
      bp: cell("129/82"),
      // 阳性条目写作 “r—谷氨酰转移酶”，化验项为 γ-谷氨酰转移酶 GGT 118 U/L。
      fattyLiver: cell("轻至中度", "high", "非均匀性可能"),
      alt: cell("163", "high"),
      ast: cell("62", "high"),
      ggt: cell("118", "high"),
      tc: cell("5.85", "high"),
      tg: cell("2.52", "high"),
      ldl: cell("3.99", "high")
    },
    imaging: {
      fattyLiver: cell("轻至中度（非均匀性可能）", "high"),
      liverCyst: noCyst(),
      kidney: cell("左肾结石约 4×4 mm；肾柱肥大可能约 23×16 mm", "high"),
      prostate: echoEven(),
      thyroid: cell("双侧回声欠均匀", "high")
    },
    findings: [
      "超重",
      "轻至中度脂肪肝（非均匀性脂肪肝可能）",
      "低密度脂蛋白胆固醇增高；总胆固醇增高；甘油三酯增高",
      "丙氨酸氨基转移酶增高，天门冬氨酸氨基转移酶增高，γ-谷氨酰转移酶增高",
      "甲状腺腺体回声欠均匀",
      "胰腺显示不清",
      "左肾结石",
      "左肾肾柱肥大可能",
      "慢性咽炎"
    ]
  }),
  checkup({
    year: 2025,
    date: "2025-03-28",
    examNo: "9320250328132",
    place: "健之维门诊部",
    heightCm: "184.0",
    metrics: {
      weight: cell("91.3"),
      bmi: cell("27.0", "high"),
      bp: cell("136/86", "plain", "本次正常"),
      fattyLiver: cell("轻度", "high"),
      alt: cell("64", "high"),
      ast: cell("28"),
      ggt: cell("76", "high"),
      tc: cell("5.71", "high"),
      tg: cell("2.71", "high"),
      ldl: cell("3.41", "high")
    },
    imaging: {
      fattyLiver: cell("轻度", "high"),
      liverCyst: noCyst(),
      kidney: cell("左肾钙化灶约 3×2 mm", "high"),
      prostate: cell("钙化灶", "high"),
      thyroid: cell("双侧回声欠均匀", "high")
    },
    findings: [
      "体重指数增高",
      "高血压病史（本次体检血压正常）",
      "低密度脂蛋白胆固醇增高；总胆固醇增高；甘油三酯增高",
      "轻度脂肪肝",
      "丙氨酸氨基转移酶增高；γ-谷氨酰转移酶增高",
      "左肾钙化灶",
      "双侧甲状腺腺体回声欠均匀",
      "前列腺钙化灶"
    ]
  }),
  checkup({
    year: 2026,
    date: "2026-03-27",
    examNo: "9320260327058",
    place: "健之维门诊部",
    heightCm: "184.5",
    metrics: {
      weight: cell("90.8"),
      bmi: cell("26.7", "high"),
      bp: cell("128/74", "plain", "本次正常"),
      fattyLiver: cell("中度", "high"),
      alt: cell("128", "high"),
      ast: cell("51", "high"),
      ggt: cell("69", "high"),
      tc: cell("5.61", "high"),
      tg: cell("2.72", "high"),
      ldl: cell("3.44", "high")
    },
    imaging: {
      fattyLiver: cell("中度", "high"),
      liverCyst: cell("肝左叶约 9×8 mm", "high"),
      kidney: cell("左肾钙化灶约 4×3 mm", "high"),
      prostate: cell("钙化灶", "high"),
      thyroid: cell("双侧回声欠均匀", "high")
    },
    findings: [
      "体重指数增高",
      "高血压病史（本次体检血压正常）",
      "中度脂肪肝",
      "甘油三酯增高；总胆固醇增高；低密度脂蛋白胆固醇增高",
      "丙氨酸氨基转移酶增高；天门冬氨酸氨基转移酶增高；γ-谷氨酰转移酶增高",
      "双侧甲状腺腺体回声欠均匀",
      "肝囊肿",
      "左肾钙化灶",
      "前列腺钙化灶"
    ]
  })
]);

export const HEALTH_DISCLAIMER = `这些内容依据七次爱康国宾体检报告的原值，以及您补充的情况整理。它不是诊断，也不能代替医生。${HEALTH_CONTEXT.medication}请按原医嘱继续服用，不要自行减量、换药或停药。`;

export const HEALTH_SUGGESTIONS = Object.freeze([
  Object.freeze({
    id: "weight",
    title: "体重",
    text: `2019 年 77.3 kg、体重指数 22.7，是这七年里最轻的一次。之后升到 2024 年 93.9 kg、27.7，2026 年 90.8 kg、26.7，报告仍写体重指数增高。按您补充的身高 ${HEALTH_CONTEXT.statedHeightCm} cm，目标大约 ${HEALTH_CONTEXT.targetWeightKg} kg，可以慢慢靠近，不必求快。少油、少糖、少盐，主食适量，蔬菜和鱼、蛋、奶可以多一些。各年量到的身高是 182.5–185.5 cm，和 ${HEALTH_CONTEXT.statedHeightCm} cm 不完全相同，表里的体重指数用当次报告。`
  }),
  Object.freeze({
    id: "bp",
    title: "血压和用药",
    text: "2019 年 142/87、2023 年 149/85，报告写血压增高；2018 年 135/85、2021 年 138/85 是正常高值。2024 年 129/82 没有列入异常。2025 年 136/86、2026 年 128/74，报告写高血压病史、本次体检血压正常。降压药继续按原来的医嘱服用。家里尽量固定时间测量，复诊时把记录带给医生，饮食少放盐。"
  }),
  Object.freeze({
    id: "liver",
    title: "肝脏",
    text: "2018、2019 年的肝脏超声没有描述脂肪肝。2021、2023、2025 年为轻度，2024 年为轻至中度（非均匀性可能），2026 年为中度。丙氨酸氨基转移酶 2023 年 157、2024 年 163 U/L，2025 年降到 64，2026 年又到 128。γ-谷氨酰转移酶 2023 年 120、2024 年 118，随后 76、69，仍高于 10–60。少饮酒，体重下来通常对脂肪肝有帮助。转氨酶和超声请交给消化内科看。2026 年肝左叶囊肿约 9×8 mm；更早几年的肝脏超声没有描述囊肿。要不要处理，请听医生的。"
  }),
  Object.freeze({
    id: "lipids",
    title: "血脂",
    text: "2018 年没有这三项血脂。2019、2021 年总胆固醇、甘油三酯、低密度脂蛋白都在当次参考范围内。2023 年起三项高于当次参考。甘油三酯 2025 年 2.71、2026 年 2.72 mmol/L，仍明显高于 1.7。低密度脂蛋白 2024 年 3.99 最高，2026 年 3.44，高于当年参考上限 3.37。少吃动物内脏、油炸和甜饮。要不要用药只能由医生决定，这里不建议自行加药或停药。"
  }),
  Object.freeze({
    id: "organs",
    title: "肾、前列腺、甲状腺",
    text: "2023 年及以前，肾脏超声写双肾形态大小位置正常。2024 年左肾结石最大约 4×4 mm，并写肾柱肥大可能约 23×16 mm。2025、2026 年报告写左肾钙化灶，约 3×2 mm、4×3 mm。多喝水，按建议复查超声；腰痛或血尿再去泌尿外科。前列腺在 2019、2021、2024 年写回声均匀，2023、2025、2026 年有钙化灶，报告按常见良性所见描述，排尿变细、费力再去看。甲状腺 2019、2021 年回声均匀，2023 年尚均匀，2024 年起双侧回声欠均匀，体检已建议结合甲状腺功能、到内分泌科随访。2018 年这两项没有做超声。"
  }),
  Object.freeze({
    id: "exercise",
    title: "运动",
    text: `减重时的运动要照顾${HEALTH_CONTEXT.lumbar}：少跑跳，少负重深蹲，少反复弯腰用力。走路、游泳，以及不加重腰痛的固定自行车，通常更好安排。出现腿麻或串痛就停下来，先让康复科或脊柱医生看过再加量。2019 年腰椎 X 线写生理曲度正常，椎体、椎间隙和附件骨结构均正常，初步意见是腰椎骨质未见明显异常。这项结果不能说明椎间盘没有问题。`
  }),
  Object.freeze({
    id: "coronary",
    title: "冠状动脉",
    text: `您提过较早发现${HEALTH_CONTEXT.coronary}。原始报告不在这七次体检里，这里没有核对，对照表也不写入这个数字。血压和血脂建议当面告诉心血管医生。这页不能说明心脏情况已经查清，也不要据此自己改药。`
  })
]);

const STATUSES = new Set(["plain", "high", "watch", "missing"]);

function checkGroup(year, rows, group) {
  for (const row of rows) {
    const item = group[row.key];
    if (!item || !STATUSES.has(item.status)) throw new Error(`${year} ${row.key} 缺少对照值`);
    if (item.status === "missing" && item.value !== "未查") throw new Error(`${year} ${row.key} 应以未查表示缺测`);
    if (item.status !== "missing" && (!item.value || item.value === "未查")) throw new Error(`${year} ${row.key} 不应把已测项目写成未查`);
  }
}

for (const entry of CHECKUPS) {
  checkGroup(entry.year, ARCHIVE_METRIC_ROWS, entry.metrics);
  checkGroup(entry.year, ARCHIVE_IMAGING_ROWS, entry.imaging);
  if (!entry.findings.length) throw new Error(`${entry.year} 缺少异常条目`);
}

export function archiveEntry(year) {
  const entry = CHECKUPS.find((item) => item.year === year);
  if (!entry) throw new Error(`没有 ${year} 年体检`);
  return entry;
}
