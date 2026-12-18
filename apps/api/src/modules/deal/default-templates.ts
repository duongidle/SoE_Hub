import { z } from "zod";
import { COM_CAP_PARAM, COM_CAP_ROLE, COM_FIXED_PARAM, COM_FIXED_ROLE, COM_MIN_ROLE, COM_REQUEST_ROLE, COM_WARN_ROLE } from "./com-cap";

/**
 * The DEFAULT SET of template tables (design module4 1.2, 3.1, 3.3, 4, 5, 6, 9): declared as data, never as code per table. A new tree (a new Manager)
 * gets a copy of this set; the Admin edits the set in `deal.default_templates` and the edit only reaches trees created afterwards (module4 3.1).
 * Everything here is an ordinary table, column and formula of the Datahub engine: the columns are made by the same commands as any template column,
 * the computed ones are Excel-style formulas (no function of the system knows about deals), and functions of the system find columns by ROLE.
 *
 * Not in this set yet, on purpose (they need the payment schedule or other later steps): Giá trị hợp đồng, Số đợt, Thanh toán, Com dự kiến của tôi, Com của deal,
 * Doanh thu tính cho tôi (a formula per person), Mức ưu tiên (BANT), the Index columns for revenue and forecast, Probation KPI "Đã đạt / Còn thiếu / % đạt".
 * `Ngày tiền về đầu tiên` and `Đã thu` are plain date and money columns for now; the payment step turns them into roll-ups of the payment table.
 * NO real figures of the commission policy are here: the two policy tables are created empty (the Manager fills them).
 */
const NAME = z.string().trim().min(1).max(100);

export const DefaultColumnSchema = z.strictObject({
  name: NAME,
  type: z.string().min(1).max(40),
  config: z.record(z.string(), z.unknown()).optional(),
  /** Template layer: `basic` (everyone) or `role` (only the people with `layer_roles`). */
  layer: z.enum(["basic", "role"]).default("basic"),
  layer_roles: z.array(z.enum(["manager", "leader", "user"])).min(1).optional(),
  storage: z.enum(["shared", "person"]).default("shared"),
  role: z.string().max(60).optional(),
  allow_edit: z.boolean().default(false),
  /** Display of the column (`thousands`, `decimals`, `unit`...): e.g. a year has no thousands separator. */
  display: z.record(z.string(), z.unknown()).optional(),
  required: z.boolean().optional(),
  default_value: z.unknown().optional(),
  description: z.string().max(1000).optional(),
  /** Hidden in the default grid view (the column is still there). */
  hidden: z.boolean().optional(),
  autofill: z.strictObject({ column: NAME, attr: z.string().min(1).max(30).optional(), sum: z.enum(["team", "tree"]).optional(), present: z.literal(true).optional() }).optional(),
});

export const DefaultTableSchema = z.strictObject({
  name: NAME,
  kind: z.enum(["shared", "personal"]),
  role_set: z.string().max(40).optional(),
  member_permission: z.enum(["view", "edit_data"]).default("view"),
  /** "Leader được thêm cột team" (module4 3.8). */
  leader_can_add_columns: z.boolean().default(false),
  /** The split lock: key columns (by name) and the main key. Off when absent. */
  split: z.strictObject({ columns: z.array(NAME).min(1).max(5), primary: NAME.optional() }).optional(),
  columns: z.array(DefaultColumnSchema).min(1).max(150),
  /** Columns added after every table of the set exists (two tables that link to each other: a link column needs its target table first). */
  late_columns: z.array(DefaultColumnSchema).max(50).optional(),
});

export const DefaultSetSchema = z.array(DefaultTableSchema).min(1).max(20);
export type DefaultColumn = z.input<typeof DefaultColumnSchema>;
export type DefaultTable = z.input<typeof DefaultTableSchema>;

// ------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------

const opts = (names: string[], meaning?: Record<string, string>) => ({ options: names.map((n) => ({ name: n, ...(meaning?.[n] ? { meaning: meaning[n] } : {}) })) });
const LOAI_DEAL = ["POD bán mới", "POD CSM", "POD Express", "PS kèm POD", "PS không kèm POD", "Data"];
const STATUS = ["Processing", "Pending", "Won", "Lost", "Disqualified", "Convert to POD", "Huỷ"];
const STATUS_MEANING = { Processing: "open", Pending: "open", Won: "won", Lost: "lost", Disqualified: "disqualified", "Convert to POD": "converted", Huỷ: "cancelled" };
const LEVELS = Array.from({ length: 10 }, (_, i) => `Level ${i}`);

// ------------------------------------------------------------------------------------------------
// Chính sách com, Tham số com (module4 9): structure only, filled by the Manager
// ------------------------------------------------------------------------------------------------

const PARAMS: DefaultTable = {
  name: "Tham số com",
  kind: "shared",
  role_set: "com_params",
  member_permission: "view",
  columns: [
    { name: "Hiệu lực từ", type: "date", role: "hieu_luc_tu", required: true },
    { name: "Tên tham số", type: "text", role: "ten_tham_so", required: true },
    { name: "Giá trị", type: "number", role: "gia_tri" },
  ],
};

const POLICY: DefaultTable = {
  name: "Chính sách com",
  kind: "shared",
  role_set: "com_policy",
  member_permission: "view",
  columns: [
    { name: "Hiệu lực từ", type: "date", role: "hieu_luc_tu", required: true },
    { name: "Nguồn lead", type: "text", role: "nguon_lead", description: "ML (Marketing Lead) hoặc SH (Sale Hunt)." },
    { name: "Level", type: "text", role: "level", description: "Level 0 đến Level 9." },
    { name: "Performance", type: "text", role: "performance", description: "Under KPI, KPI, Goal, Out performance." },
    { name: "Doanh thu tối thiểu", type: "currency", role: "doanh_thu_toi_thieu" },
    { name: "Tỉ lệ", type: "percent", role: "ti_le" },
  ],
};

// ------------------------------------------------------------------------------------------------
// Deals (module4 4.1-4.5)
// ------------------------------------------------------------------------------------------------

/** The date a commission policy is looked up at: the closing date, or the expected one while the deal is open. */
const POLICY_DATE = 'IF([Closing date]="",[Ngày dự kiến chốt],[Closing date])';
const latest = (table: string, extra = "", at = POLICY_DATE) => `MAXIFS([${table}].[Hiệu lực từ],${extra}[${table}].[Hiệu lực từ],"<="&${at})`;
/** The formulas of the template before 13/12/2026, kept to catch up a tree that still has them (`tree-templates.ts`): a formula the Manager edited is never overwritten. */
export const LEGACY_FORMULAS = {
  tiLeComSale: (): string => TI_LE_COM_SALE.replace('OR([Loại deal]="POD bán mới",[Loại deal]="POD CSM",[Loại deal]="Data")', 'OR([Loại deal]="POD bán mới",[Loại deal]="POD CSM")'),
  tranCom: (): string => `=IF([Nhóm dịch vụ]="PS",${capParam("Trần chia PS")},${capParam(COM_CAP_PARAM)})`,
  ledgerCom: '=IF([Trạng thái]="Tạm tính",IF([Com sale]="","",[Com sale]*[% com]),[Com cố định])',
  kpiTong: "=[KPI Software]+[KPI Non-software]",
  doanhThuTong: (): string => "=" + sumTypes(GROUPS[0]!.types.filter((t) => t !== "Data"), "Doanh thu tính cho tôi", "Ngày tiền về"),
  doanhThuTeam: (): string => `=SUMIFS(${DOT("Số tiền về (chưa VAT)")},${DOT_MONTH("Ngày tiền về")})`,
  doanhThuTeamDescription: "Tiền về của mọi deal bạn thấy, mỗi deal một lần (không nhân % chia).",
  doanhThuTongNew: (): string => "=" + sumTypes([...GROUPS[0]!.types, "Data"], "Doanh thu tính cho tôi", "Ngày tiền về"),
  /** The personal revenue columns before 18/12/2026 (read "Đợt thanh toán"), by column name: every generation a tree may still have. */
  doanhThuCaNhan: (name: string): string[] => {
    const g = GROUPS.find((x) => `Doanh thu ${x.name}` === name);
    if (name === "Doanh thu Data") return ["=" + sumTypes(["Data"], "Doanh thu tính cho tôi", "Ngày tiền về")];
    if (!g) return [];
    if (g.name !== "Tổng") return ["=" + sumTypes(g.types, "Doanh thu tính cho tôi", "Ngày tiền về")];
    return [LEGACY_FORMULAS.doanhThuTong(), LEGACY_FORMULAS.doanhThuTongNew()];
  },
};
export const TI_LE_COM_SALE =
  `=IF(OR([Loại deal]="POD bán mới",[Loại deal]="POD CSM",[Loại deal]="Data"),IF(OR([Nguồn lead]="",[Level BC]="",[Performance BC]=""),"",` +
  `SUMIFS([Chính sách com].[Tỉ lệ],[Chính sách com].[Hiệu lực từ],${latest("Chính sách com")},[Chính sách com].[Nguồn lead],[Nguồn lead],[Chính sách com].[Level],[Level BC],[Chính sách com].[Performance],[Performance BC])),` +
  `IF([Nhóm dịch vụ]="PS",SUMIFS([Tham số com].[Giá trị],[Tham số com].[Tên tham số],"Tỉ lệ PS POD",[Tham số com].[Hiệu lực từ],${latest("Tham số com", '[Tham số com].[Tên tham số],"Tỉ lệ PS POD",')}),""))`;

/** The cap of the total `% com` of one deal (module4 mục 9): PS -> `Trần chia PS`, else `Tỉ lệ SoE`; empty while the parameter is not entered. */
// A deal with no date yet is capped by the version in force today.
const CAP_DATE = 'IF([Closing date]<>"",[Closing date],IF([Ngày dự kiến chốt]<>"",[Ngày dự kiến chốt],TODAY()))';
export const capParam = (name: string) =>
  `IF(COUNTIFS([Tham số com].[Tên tham số],"${name}",[Tham số com].[Hiệu lực từ],${latest("Tham số com", `[Tham số com].[Tên tham số],"${name}",`, CAP_DATE)})=0,"",` +
  `SUMIFS([Tham số com].[Giá trị],[Tham số com].[Tên tham số],"${name}",[Tham số com].[Hiệu lực từ],${latest("Tham số com", `[Tham số com].[Tên tham số],"${name}",`, CAP_DATE)}))`;
/** The ceiling is 100% of the com sale; the policy rate `Tỉ lệ SoE` is only a minimum (Dương 13/12/2026). */
export const TRAN_COM = `=IF([Nhóm dịch vụ]="PS",${capParam("Trần chia PS")},1)`;
/** The policy minimum, for the deals whose % com is a share of the com sale (POD, Data); POD Express has a fixed amount and PS a share of its own fund. */
const MUC_COM_TOI_THIEU = `=IF(OR([Loại deal]="POD bán mới",[Loại deal]="POD CSM",[Loại deal]="Data"),${capParam(COM_CAP_PARAM)},"")`;
const COM_CO_DINH = `=IF([Loại deal]="POD Express",${capParam(COM_FIXED_PARAM)},"")`;
const TONG_PCT_COM = `ATTRSUM([Người tham gia], "% com")`;
/** "Dưới mức tối thiểu" / "Lệch % theo Request": a deal with no split yet is not warned while it is open (it is "chưa chia", a different state). */
const WARN_ACTIVE = `OR(${TONG_PCT_COM}>0,[Status]="Won")`;
const WARN_MIN = `AND([Mức com tối thiểu]<>"",${WARN_ACTIVE},${TONG_PCT_COM}<[Mức com tối thiểu]-0.000000001)`;
const WARN_REQ = `AND([% com SoE theo Request]<>"",${WARN_ACTIVE},ABS(${TONG_PCT_COM}-[% com SoE theo Request])>0.000000001)`;
export const CANH_BAO_COM = `=IF(${WARN_MIN},"Dưới mức tối thiểu","")&IF(AND(${WARN_MIN},${WARN_REQ}),"; ","")&IF(${WARN_REQ},"Lệch % theo Request","")`;

// ------------------------------------------------------------------------------------------------
// BANT and the queue "Cần chấm lại hôm nay" (module4 8): the rule H-002 is a FORMULA of the template, the Admin or Manager edits it when the criteria change
// ------------------------------------------------------------------------------------------------
const BANT_LEVELS = ["Có bằng chứng", "Chưa rõ", "Âm"];
const PRIORITY = ["P1 – Ưu tiên cao", "P2 – Ưu tiên trung bình", "P3 – Ưu tiên thấp", "Chưa đủ dữ liệu", "Không đánh giá"];
const isNeg = ["Budget", "Authority", "Need", "Timeline"].map((n) => `[${n}]="Âm"`).join(",");
const BANT_AUTO =
  '=IF([Nhóm dịch vụ]<>"POD","Không đánh giá",IF(OR([Budget]="",[Authority]="",[Need]="",[Timeline]=""),"Chưa chấm",' +
  `IF(OR(${isNeg}),"P3 – Ưu tiên thấp",` +
  'IF(OR([Need]="Chưa rõ",AND([Budget]="Chưa rõ",[Authority]="Chưa rõ",[Timeline]="Chưa rõ")),"Chưa đủ dữ liệu",' +
  'IF(AND([Need]="Có bằng chứng",[Authority]="Có bằng chứng",OR([Budget]="Có bằng chứng",[Timeline]="Có bằng chứng")),"P1 – Ưu tiên cao","P2 – Ưu tiên trung bình")))))';
const BANT_ORDER =
  '=IF([Mức ưu tiên]="P1 – Ưu tiên cao",1,IF([Mức ưu tiên]="P2 – Ưu tiên trung bình",2,IF([Mức ưu tiên]="Chưa đủ dữ liệu",3,IF([Mức ưu tiên]="P3 – Ưu tiên thấp",4,5))))';
/** Open POD deals only; never scored, last scored over 7 days ago, closing within 14 days and last scored over 3 days ago, or Status / expected closing date / revenue changed since. */
const BANT_RECHECK =
  '=IF(AND(OR([Status]="Processing",[Status]="Pending"),[Nhóm dịch vụ]="POD",[Mức ưu tiên ghi đè]<>"Không đánh giá"),' +
  'IF([Chấm BANT lần cuối]="","Chưa chấm lần nào",' +
  'IF(TODAY()-INT([Chấm BANT lần cuối])>7,"Quá 7 ngày",' +
  'IF(AND([Ngày dự kiến chốt]<>"",[Ngày dự kiến chốt]-TODAY()<=14,TODAY()-INT([Chấm BANT lần cuối])>3),"Sắp chốt, quá 3 ngày",' +
  'IF(INT([Ngày đổi dữ liệu deal])>INT([Chấm BANT lần cuối]),"Dữ liệu deal đã đổi","")))),"")';
const BANT_COLUMNS: DefaultColumn[] = [
  { name: "Budget", type: "single_select", config: opts(BANT_LEVELS), role: "bant_b", allow_edit: true },
  { name: "Authority", type: "single_select", config: opts(BANT_LEVELS), role: "bant_a", allow_edit: true },
  { name: "Need", type: "single_select", config: opts(BANT_LEVELS), role: "bant_n", allow_edit: true },
  { name: "Timeline", type: "single_select", config: opts(BANT_LEVELS), role: "bant_t", allow_edit: true },
  { name: "Chấm BANT lần cuối", type: "field_modified", config: { watch: ["Budget", "Authority", "Need", "Timeline"] }, role: "bant_cham", description: "Lúc người dùng sửa một trong bốn cột B, A, N, T lần cuối. Lịch sử mỗi lần chấm nằm trong lịch sử dòng." },
  { name: "Ngày đổi dữ liệu deal", type: "field_modified", config: { watch: ["Status", "Ngày dự kiến chốt", "Doanh thu dự kiến"] }, hidden: true },
  { name: "Mức ưu tiên tự tính", type: "formula", config: { formula: BANT_AUTO, result_type: "text" }, description: "Quy tắc H-002 (Module 4 mục 8). Sửa công thức khi có tiêu chí mới." },
  { name: "Mức ưu tiên ghi đè", type: "single_select", config: opts(PRIORITY), allow_edit: true, description: "Chọn để ghi đè mức tự tính." },
  { name: "Mức ưu tiên", type: "formula", config: { formula: '=IF([Mức ưu tiên ghi đè]<>"",[Mức ưu tiên ghi đè],[Mức ưu tiên tự tính])', result_type: "text" }, role: "muc_uu_tien" },
  { name: "Thứ tự ưu tiên", type: "formula", config: { formula: BANT_ORDER, result_type: "number" }, role: "thu_tu_uu_tien", hidden: true, description: "Để sắp view \"Ưu tiên hôm nay\": 1 = P1 ... 5 = còn lại." },
  { name: "Cần chấm lại", type: "formula", config: { formula: BANT_RECHECK, result_type: "text" }, role: "can_cham_lai", description: "Hàng chờ \"Cần chấm lại hôm nay\": khác rỗng là deal cần chấm lại (lý do ghi trong ô)." },
];

const PEOPLE = "Người tham gia";
const DOT_TABLE = "Đợt thanh toán";
const DOT_LINK = "Đợt thanh toán";
/** `Com dự kiến` = value of the deal (contract value, or Doanh thu when no schedule) × commission rate × the person's share. */
const COM_DU_KIEN = (pct: string): string => `=IF([Tỉ lệ com sale]="",0,IF([Giá trị hợp đồng]>0,[Giá trị hợp đồng],[Doanh thu])*[Tỉ lệ com sale]*[${pct}])`;
/** `Com chờ nhận` = the part of the contract not yet paid × commission rate × the person's share. */
const COM_CHO_NHAN = (pct: string): string => `=IF([Tỉ lệ com sale]="",0,MAX(0,[Giá trị hợp đồng]-[Đã thu])*[Tỉ lệ com sale]*[${pct}])`;
/** The code a deal has in the system it came from (`nguồn:mã`, like the instalments): `deal.upsert` finds the deal by it, so a call twice never makes a second deal (module13 11). */
export const EXTERNAL_ID_COLUMN = { name: "Mã ngoài", type: "text", role: "ma_ngoai", hidden: true, description: "Mã deal do hệ thống ngoài đặt (`nguồn:mã`). Hệ thống ghi khi Automation hay API gọi `deal.upsert`; dùng để gọi lại không sinh deal trùng." } as const;

const DEALS: DefaultTable = {
  name: "Deals",
  kind: "shared",
  role_set: "deals",
  member_permission: "edit_data",
  split: { columns: [PEOPLE], primary: PEOPLE },
  columns: [
    { name: "Tên công ty", type: "text", role: "ten_cong_ty", required: true, allow_edit: true },
    { name: "Loại deal", type: "single_select", config: opts(LOAI_DEAL), role: "loai_deal", required: true },
    { name: "Start date", type: "date", role: "ngay_bat_dau", required: true, allow_edit: true },
    { name: "Ngày dự kiến chốt", type: "date", role: "ngay_du_kien_chot", allow_edit: true },
    { name: "Status", type: "single_select", config: opts(STATUS, STATUS_MEANING), role: "trang_thai", default_value: "Processing", allow_edit: true, description: "Won chỉ do hệ thống đặt khi tiền về đợt đầu; Huỷ chỉ Manager." },
    { name: "Ngày đổi Status", type: "field_modified", config: { watch: ["Status"] }, hidden: true },
    { name: "Ngày đóng (sửa tay)", type: "date", role: "ngay_dong_tay", description: "Manager nhập khi biết ngày chính xác hơn ngày tự tính." },
    { name: DOT_LINK, type: "relation", config: { target_table: DOT_TABLE, multiple: true }, role: "dot_thanh_toan", hidden: true, description: "Ghi bởi lệnh lập lịch thanh toán." },
    { name: "Ngày tiền về đầu tiên", type: "rollup", config: { relation: DOT_LINK, target_column: "Ngày tiền về", fn: "min" }, hidden: true, description: "Ngày tiền về sớm nhất trong các đợt của deal (bảng Đợt thanh toán)." },
    {
      name: "Closing date",
      type: "formula",
      config: { formula: '=IF([Ngày đóng (sửa tay)]<>"",[Ngày đóng (sửa tay)],IF([Status]="Won",[Ngày tiền về đầu tiên],IF(OR([Status]="Lost",[Status]="Disqualified",[Status]="Convert to POD",[Status]="Huỷ"),INT([Ngày đổi Status]),"")))', result_type: "date" },
      role: "ngay_chot",
    },
    { name: "Ghi chú", type: "long_text", allow_edit: true },
    { name: "Việc tiếp theo", type: "next_task", role: "viec_tiep_theo", description: "Việc mở gắn deal có hạn sớm nhất (Workhub điền, không sửa tay). Trống: deal chưa có việc nào đang mở." },
    { name: "Hạn việc tiếp theo", type: "next_task_due", role: "han_viec_tiep_theo", description: "Hạn của việc tiếp theo (Workhub điền, không sửa tay)." },
    { name: "Sale", type: "text", allow_edit: true, description: "Email hoặc tên sale (sale không phải người dùng SoE Hub)." },
    { name: "Doanh thu dự kiến", type: "currency", allow_edit: true, role: "doanh_thu_du_kien" },
    { name: "Đã thu", type: "rollup", config: { relation: DOT_LINK, target_column: "Số tiền về (chưa VAT)", fn: "sum" }, role: "da_thu", hidden: true, description: "Tổng số tiền về (chưa VAT) của các đợt của deal." },
    { name: "Doanh thu", type: "formula", config: { formula: '=IF([Status]="Won",[Đã thu],[Doanh thu dự kiến])', result_type: "number" }, role: "doanh_thu" },
    { name: "Nguồn lead", type: "single_select", role: "nguon_lead", config: opts(["ML", "SH"]), allow_edit: true },
    { name: "Level BC", type: "single_select", role: "level_bc", config: opts(LEVELS), allow_edit: true },
    { name: "Performance BC", type: "single_select", role: "performance_bc", config: opts(["Under KPI", "KPI", "Goal", "Out performance"]), allow_edit: true },
    { name: "Mã số thuế", type: "text", allow_edit: true },
    { name: "Nhóm dịch vụ", type: "formula", config: { formula: '=IF(LEFT([Loại deal],3)="POD","POD",IF(LEFT([Loại deal],2)="PS","PS","Khác"))', result_type: "text" }, hidden: true },
    { name: "Trần % com", type: "formula", config: { formula: TRAN_COM, result_type: "percent" }, role: COM_CAP_ROLE, hidden: true, description: "Mức trần tổng % com của người tham gia deal: deal PS lấy `Trần chia PS` (Tham số com, bản hiệu lực theo ngày chốt; trống khi chưa có tham số thì không chặn), deal khác là 100% com sale. Manager sửa công thức khi đổi luật." },
    { name: "Mức com tối thiểu", type: "formula", config: { formula: MUC_COM_TOI_THIEU, result_type: "percent" }, role: COM_MIN_ROLE, hidden: true, description: "Mức tối thiểu tổng % com theo chính sách (`Tỉ lệ SoE` của Tham số com) cho deal POD và Data. Thấp hơn thì cảnh báo, không chặn. Trống khi chưa có tham số." },
    { name: "% com SoE theo Request", type: "percent", role: COM_REQUEST_ROLE, allow_edit: true, description: "Tổng % com của SoE mà BC chốt trong request (nhập tay, từ BPM hoặc API). Trống thì không so với tổng % com đã chia." },
    { name: "Com cố định", type: "formula", config: { formula: COM_CO_DINH, result_type: "number" }, role: COM_FIXED_ROLE, hidden: true, description: "Com cố định theo deal (POD Express lấy `Com POD Express` của Tham số com, loại khác để trống). Khi đợt đầu về, Sổ com sinh một dòng này cho SoE Leading. Manager sửa công thức khi đổi luật." },
    { name: "Mã deal", type: "formula", config: { formula: '="D-"&TEXT(ROW_NO(),"000000")', result_type: "text" }, role: "ma_deal" },
    EXTERNAL_ID_COLUMN,
    { name: "Tỉ lệ com sale", type: "formula", config: { formula: TI_LE_COM_SALE, result_type: "percent" } },
    ...BANT_COLUMNS,
    {
      name: PEOPLE,
      type: "user",
      role: "nguoi_tham_gia",
      config: {
        attrs: [
          { key: "vai_tro", label: "Vai trò", kind: "select", options: ["Leading", "Associate", "Advisor"] },
          { key: "ty_le_dt", label: "% doanh thu", kind: "percent", default: 0, sum_max: 1, default_when: { attr: "vai_tro", value: "Leading", set: 1, only_one: true } },
          { key: "ty_le_com", label: "% com", kind: "percent", default: 0, cap_role: COM_CAP_ROLE },
          { key: "tinh_deal", label: "Tính vào số deal", kind: "boolean", default: false, default_when: { attr: "vai_tro", value: "Leading", set: true } },
        ],
      },
    },
    // "Của tôi" = formulas of the viewer functions (Dương 22/11/2026, module2 6.2): the Manager changes the layout of the people columns by editing these.
    // The commands read the values through the roles `vai_tro_cua_toi`, `pct_doanh_thu_cua_toi`, `pct_com_cua_toi`, `tinh_deal_cua_toi` (module4 4.1).
    { name: "Vai trò của tôi", type: "formula", config: { formula: `=ATTR([${PEOPLE}], ME(), "Vai trò")`, result_type: "text" }, role: "vai_tro_cua_toi", hidden: true, description: "Vai trò của người xem trong Người tham gia (công thức dùng ME và ATTR; sửa khi đổi cách bố trí cột người)." },
    { name: "% doanh thu của tôi", type: "formula", config: { formula: `=ATTR([${PEOPLE}], ME(), "% doanh thu")`, result_type: "percent" }, role: "pct_doanh_thu_cua_toi", hidden: true, description: "% doanh thu của người xem (công thức dùng ME và ATTR)." },
    { name: "% Com cá nhân", type: "formula", config: { formula: `=ATTR([${PEOPLE}], ME(), "% com")`, result_type: "percent" }, role: "pct_com_cua_toi", hidden: true, description: "% com của người xem, trên com sale (deal PS: % trên quỹ PS). Công thức dùng ME và ATTR." },
    { name: "Tính vào số deal của tôi", type: "formula", config: { formula: `=IF(ATTR([${PEOPLE}], ME(), "Tính vào số deal")=TRUE,TRUE,FALSE)`, result_type: "checkbox" }, role: "tinh_deal_cua_toi", hidden: true, description: "Deal tính vào số deal của người xem (công thức dùng ME và ATTR)." },
    { name: "Tổng % com đã chia", type: "formula", config: { formula: `=ATTRSUM([${PEOPLE}], "% com")`, result_type: "percent" }, layer: "role", layer_roles: ["manager"], description: "Tổng % com của mọi người trong Người tham gia (công thức dùng ATTRSUM). % com là % trên com sale (deal PS: % trên quỹ PS)." },
    { name: "Cảnh báo com", type: "formula", config: { formula: CANH_BAO_COM, result_type: "text" }, role: COM_WARN_ROLE, layer: "role", layer_roles: ["manager"], description: "Dưới mức tối thiểu `Tỉ lệ SoE` (cột Mức com tối thiểu) hoặc khác `% com SoE theo Request`. Cảnh báo, không chặn." },
    { name: "% com của team", type: "formula", config: { formula: `=ATTRSUM([${PEOPLE}], "% com", "của tôi")`, result_type: "percent" }, layer: "role", layer_roles: ["leader"], description: "% com của team: tổng % com (trên com sale) của những người trong team của người xem. Công thức dùng ATTRSUM." },
    { name: "% doanh thu của team", type: "formula", config: { formula: `=ATTRSUM([${PEOPLE}], "% doanh thu", "của tôi")`, result_type: "percent" }, layer: "role", layer_roles: ["leader"], description: "Tổng % doanh thu của những người trong team của người xem (công thức dùng ATTRSUM)." },
    { name: "Giá trị hợp đồng", type: "rollup", config: { relation: DOT_LINK, target_column: "Số tiền dự kiến (chưa VAT)", fn: "sum" }, role: "gia_tri_hop_dong", description: "Tổng số tiền dự kiến (chưa VAT) của các đợt. Deal chưa có lịch thì 0." },
    // One value per reader (the formulas read person-stored columns, module4 3.4): each person sees their own figure.
    { name: "Doanh thu tính cho tôi", type: "formula", config: { formula: "=[Doanh thu]*[% doanh thu của tôi]", result_type: "number" }, role: "doanh_thu_duoc_tinh", description: "Doanh thu của deal × % doanh thu của mình. Mỗi người một giá trị." },
    { name: "Com dự kiến của tôi", type: "formula", config: { formula: COM_DU_KIEN("% Com cá nhân"), result_type: "number" }, description: "Tạm tính: giá trị hợp đồng (deal chưa có lịch thì Doanh thu) × Tỉ lệ com sale × % Com cá nhân. Mỗi người một giá trị." },
    { name: "Com chờ nhận của tôi", type: "formula", config: { formula: COM_CHO_NHAN("% Com cá nhân"), result_type: "number" }, description: "Các đợt chưa về × Tỉ lệ com sale × % Com cá nhân." },
    { name: "Doanh thu của team", type: "formula", config: { formula: "=[Doanh thu]*[% doanh thu của team]", result_type: "number" }, layer: "role", layer_roles: ["leader"] },
    { name: "Com dự kiến của team", type: "formula", config: { formula: COM_DU_KIEN("% com của team"), result_type: "number" }, layer: "role", layer_roles: ["leader"] },
    { name: "Com chờ nhận của team", type: "formula", config: { formula: COM_CHO_NHAN("% com của team"), result_type: "number" }, layer: "role", layer_roles: ["leader"] },
    { name: "Dự kiến chưa ký tính cho tôi", type: "formula", config: { formula: '=IF(AND(OR([Status]="Processing",[Status]="Pending"),[Giá trị hợp đồng]=0),[Doanh thu dự kiến]*[% doanh thu của tôi],0)', result_type: "number" }, hidden: true, description: "Forecast chưa ký: deal đang mở chưa có lịch, phần của mình." },
  ],
  // Columns that read the ledger, a table made after Deals.
  late_columns: [
    { name: "Sổ com", type: "relation", config: { target_table: "Sổ com", multiple: true }, role: "so_com", hidden: true, description: "Ghi bởi lệnh xác nhận tiền về và điều chỉnh com." },
    { name: "Com đã nhận của tôi", type: "rollup", config: { relation: "Sổ com", target_column: "Com đã nhận của tôi", fn: "sum" }, description: "Dòng Sổ com của chính bạn đã chốt hoặc điều chỉnh." },
    { name: "Com tạm tính của tôi", type: "rollup", config: { relation: "Sổ com", target_column: "Com tạm tính của tôi", fn: "sum" }, description: "Dòng Sổ com của chính bạn đang Tạm tính." },
    { name: "Com đã nhận của team", type: "rollup", config: { relation: "Sổ com", target_column: "Com đã nhận", fn: "sum" }, layer: "role", layer_roles: ["leader"], description: "Mọi dòng Sổ com của team đã chốt hoặc điều chỉnh (Sổ com theo khoá phân chia)." },
    { name: "Com tạm tính của team", type: "rollup", config: { relation: "Sổ com", target_column: "Com tạm tính", fn: "sum" }, layer: "role", layer_roles: ["leader"], description: "Mọi dòng Sổ com của team đang Tạm tính." },
    { name: "Com của deal", type: "rollup", config: { relation: "Sổ com", target_column: "Com", fn: "sum" }, layer: "role", layer_roles: ["manager"], description: "Mọi dòng Sổ com của deal (chỉ Manager thấy)." },
  ],
};

// ------------------------------------------------------------------------------------------------
// Index (module4 5): one row per month, count columns over Deals. Revenue and forecast columns come with the payment step.
// ------------------------------------------------------------------------------------------------

const GROUPS: { name: string; types: string[] }[] = [
  { name: "Tổng", types: LOAI_DEAL.filter((t) => t !== "Data") },
  { name: "POD", types: ["POD bán mới", "POD CSM"] },
  { name: "PS", types: ["PS kèm POD", "PS không kèm POD"] },
  { name: "POD Express", types: ["POD Express"] },
];
const MONTH = (col: string) => `[Deals].[${col}],">="&[Tháng],[Deals].[${col}],"<"&EDATE([Tháng],1)`;
/** Count of the deals of the given types in the month, by the date column; `mine`: only deals the reader counts as theirs (a person's own Index). */
function count(types: string[], dateCol: string, status: string | null, mine: boolean): string {
  const flag = mine ? ',[Deals].[Tính vào số deal của tôi],TRUE' : "";
  const st = status ? `,[Deals].[Status],"${status}"` : "";
  return types.map((t) => `COUNTIFS([Deals].[Loại deal],"${t}",${MONTH(dateCol)}${st}${flag})`).join("+");
}

function indexColumns(): DefaultColumn[] {
  const cols: DefaultColumn[] = [{ name: "Tháng", type: "date", role: "thang", required: true, description: "Ngày đầu tháng. Worker thêm dòng tháng mới vào ngày 1." }];
  const f = (name: string, formula: string, result: string, extra: Partial<DefaultColumn> = {}): void => {
    cols.push({ name, type: "formula", config: { formula: `=${formula}`, result_type: result }, ...extra });
  };
  for (const g of GROUPS) {
    const n = (label: string) => `${label} ${g.name}`;
    f(n("Nhận"), count(g.types, "Start date", null, true), "number");
    f(n("Disqualified"), count(g.types, "Start date", "Disqualified", true), "number");
    f(n("Pending"), count(g.types, "Start date", "Pending", true), "number");
    f(n("Qualified"), `[${n("Nhận")}]-[${n("Disqualified")}]`, "number");
    f(n("Lost"), count(g.types, "Closing date", "Lost", true), "number");
    f(n("Won"), count(g.types, "Closing date", "Won", true), "number");
  }
  f("CR1", 'IF([Nhận Tổng]=0,"",[Qualified Tổng]/[Nhận Tổng])', "percent");
  f("CR2", 'IF([Qualified Tổng]=0,"",[Won Tổng]/[Qualified Tổng])', "percent");
  // Leader and Manager also see the team / the tree: every deal they see once, not only the ones they count as theirs.
  const team = { layer: "role" as const, layer_roles: ["leader", "manager"] as ("leader" | "manager")[] };
  const g0 = GROUPS[0]!;
  f("Nhận (team)", count(g0.types, "Start date", null, false), "number", team);
  f("Disqualified (team)", count(g0.types, "Start date", "Disqualified", false), "number", team);
  f("Qualified (team)", "[Nhận (team)]-[Disqualified (team)]", "number", team);
  f("Lost (team)", count(g0.types, "Closing date", "Lost", false), "number", team);
  f("Won (team)", count(g0.types, "Closing date", "Won", false), "number", team);
  f("CR1 (team)", 'IF([Nhận (team)]=0,"",[Qualified (team)]/[Nhận (team)])', "percent", team);
  f("CR2 (team)", 'IF([Qualified (team)]=0,"",[Won (team)]/[Qualified (team)])', "percent", team);
  return cols;
}

const DOT = (col: string) => `[Đợt thanh toán].[${col}]`;
const DOT_MONTH = (col: string) => `${DOT(col)},">="&[Tháng],${DOT(col)},"<"&EDATE([Tháng],1)`;
const QUARTER_START = "DATE(YEAR([Tháng]),(QUARTER([Tháng])-1)*3+1,1)";
const QUARTER_RANGE = (col: string) => `[Deals].[${col}],">="&${QUARTER_START},[Deals].[${col}],"<"&EDATE(${QUARTER_START},3)`;
const REVENUE_OF_PEOPLE = (col: string) => `[Doanh thu theo người].[${col}]`;
/** Personal revenue (Dương 18/12/2026): the rows of "Doanh thu theo người" of the reader (the owner of the Index), by deal type and the day the money arrived: the same source as the team figure, so an unconfirmed instalment is not counted. */
const sumPeople = (types: string[]): string =>
  types.map((t) => `SUMIFS(${REVENUE_OF_PEOPLE("Doanh thu")},${REVENUE_OF_PEOPLE("Người")},ME(),${REVENUE_OF_PEOPLE("Loại deal")},"${t}",${REVENUE_OF_PEOPLE("Ngày tiền về")},">="&[Tháng],${REVENUE_OF_PEOPLE("Ngày tiền về")},"<"&EDATE([Tháng],1))`).join("+");
/** The groups of the personal revenue columns: "Tổng" includes Data (same definition as "KPI tổng"), the groups add up to Tổng. */
export const DOANH_THU_CA_NHAN: { name: string; formula: string }[] = [
  ...[ "Tổng", "POD", "PS", "POD Express"].map((n) => ({ name: `Doanh thu ${n}`, formula: "=" + sumPeople(n === "Tổng" ? [...GROUPS[0]!.types, "Data"] : GROUPS.find((g) => g.name === n)!.types) })),
  { name: "Doanh thu Data", formula: "=" + sumPeople(["Data"]) },
];
const sumTypes = (types: string[], valueCol: string, dateCol: string): string => types.map((t) => `SUMIFS(${DOT(valueCol)},${DOT("Loại deal")},"${t}",${DOT_MONTH(dateCol)})`).join("+");
/** Index columns that read the payments (made after every table of the set exists, so they are late columns): revenue by the day the money arrived, forecast, Winrate of the quarter. */
/** The revenue of the people of the team in the month, from the table of the people (Dương 14/12/2026): the same source as `Đã đạt` of Probation KPI. A deal split between two teams counts once in the tree; an instalment not confirmed yet has no row, so it is not counted. */
export const DOANH_THU_TEAM = `=SUMIFS(${REVENUE_OF_PEOPLE("Doanh thu")},${REVENUE_OF_PEOPLE("Ngày tiền về")},">="&[Tháng],${REVENUE_OF_PEOPLE("Ngày tiền về")},"<"&EDATE([Tháng],1))`;
export const DOANH_THU_TEAM_DESCRIPTION = "Doanh thu của những người bạn thấy (team của Leader, cả cây của Manager) theo ngày tiền về, từ bảng Doanh thu theo người. Đợt chưa xác nhận chưa tính.";
function indexLateColumns(): DefaultColumn[] {
  const cols: DefaultColumn[] = [];
  const f = (name: string, formula: string, result: string, extra: Partial<DefaultColumn> = {}): void => {
    cols.push({ name, type: "formula", config: { formula: `=${formula}`, result_type: result }, ...extra });
  };
  const sumOf = sumTypes;
  // "Doanh thu Tổng" has the same definition as "KPI tổng": Data is a group of it (Opus 13/12/2026). The counts of deals (Nhận, Won, winrate) still leave Data out.
  for (const g of GROUPS) f(`Doanh thu ${g.name}`, DOANH_THU_CA_NHAN.find((x) => x.name === `Doanh thu ${g.name}`)!.formula.slice(1), "number");
  const pod = GROUPS[0]!.types;
  f("Forecast đã ký", sumOf(pod, "Chờ về tính cho tôi", "Hạn"), "number", { description: "Đợt chưa về có hạn trong tháng của deal đã có lịch, phần của mình (module4 11)." });
  f("Forecast chưa ký", pod.map((t) => `SUMIFS([Deals].[Dự kiến chưa ký tính cho tôi],[Deals].[Loại deal],"${t}",${MONTH("Ngày dự kiến chốt")})`).join("+"), "number", { description: "Doanh thu dự kiến của deal đang mở chưa có lịch, có Ngày dự kiến chốt trong tháng (module4 11)." });
  f("Doanh thu Data", DOANH_THU_CA_NHAN.find((x) => x.name === "Doanh thu Data")!.formula.slice(1), "number", { description: "Doanh thu Data (phí dịch vụ Data thuần) theo ngày tiền về. Doanh thu Tổng đã gồm Data (cùng định nghĩa với KPI tổng)." });
  f("Forecast Tổng", "[Forecast đã ký]+[Forecast chưa ký]", "number");
  const qn = (status: string | null, dateCol: string) => pod.map((t) => `COUNTIFS([Deals].[Loại deal],"${t}",${QUARTER_RANGE(dateCol)}${status ? `,[Deals].[Status],"${status}"` : ""},[Deals].[Tính vào số deal của tôi],TRUE)`).join("+");
  f("Winrate quý", `IF((${qn(null, "Start date")})-(${qn("Disqualified", "Start date")})=0,"",(${qn("Won", "Closing date")})/((${qn(null, "Start date")})-(${qn("Disqualified", "Start date")})))`, "percent", { description: "Won đóng trong quý ÷ Qualified nhận trong quý (như sheet Index)." });
  const team = { layer: "role" as const, layer_roles: ["leader", "manager"] as ("leader" | "manager")[] };
  f("Doanh thu Tổng (team)", DOANH_THU_TEAM.slice(1), "number", { ...team, description: DOANH_THU_TEAM_DESCRIPTION });
  return cols;
}

const INDEX: DefaultTable = { name: "Index", kind: "personal", role_set: "index", leader_can_add_columns: true, columns: indexColumns(), late_columns: indexLateColumns() };

// ------------------------------------------------------------------------------------------------
// Probation KPI (module4 6): the plan. "Đã đạt / Còn thiếu / % đạt" come with the payment step.
// ------------------------------------------------------------------------------------------------

const REV = (col: string) => `[Doanh thu theo người].[${col}]`;
/** Sum of the revenue of the person of THIS row between two dates (`from` inclusive, `to` exclusive). */
const PROGRESS_BODY = (from: string, to: string) => `SUMIFS(${REV("Doanh thu")},${REV("Người")},[Người],${REV("Ngày tiền về")},">="&${from},${REV("Ngày tiền về")},"<"&${to})`;
const PROGRESS = (from: string, to: string) => `=${PROGRESS_BODY(from, to)}`;
const QUARTER_OF_TODAY = "DATE(YEAR(TODAY()),(QUARTER(TODAY())-1)*3+1,1)";

/** `Data` counts toward KPI as a group of its own (module4 6, Dương 13/12/2026): the plan has a column, the progress (`Đã đạt`) already sums every deal type. */
export const KPI_DATA_COLUMN = { name: "KPI Data", type: "currency", allow_edit: true, description: "Kế hoạch doanh thu Data (phí dịch vụ Data thuần, đã trừ chi phí công cụ). Cộng vào KPI tổng." } as const;
export const KPI_TONG = "=[KPI Software]+[KPI Non-software]+[KPI Data]";
const KPI: DefaultTable = {
  name: "Probation KPI",
  kind: "shared",
  role_set: "kpi",
  member_permission: "edit_data",
  leader_can_add_columns: true,
  split: { columns: ["Người"], primary: "Người" },
  columns: [
    { name: "Người", type: "user" },
    { name: "Năm", type: "number", role: "nam", required: true, allow_edit: true, display: { thousands: false } },
    { name: "KPI Software", type: "currency", allow_edit: true },
    { name: "KPI Non-software", type: "currency", allow_edit: true },
    KPI_DATA_COLUMN,
    { name: "KPI tổng", type: "formula", config: { formula: KPI_TONG, result_type: "number" }, description: "KPI Software + KPI Non-software + KPI Data." },
    { name: "Hệ số Goal", type: "number", default_value: 1.5, allow_edit: true },
    { name: "Goal", type: "formula", config: { formula: "=[KPI tổng]*[Hệ số Goal]", result_type: "number" } },
    { name: "% Q1", type: "percent", allow_edit: true },
    { name: "% Q2", type: "percent", allow_edit: true },
    { name: "% Q3", type: "percent", allow_edit: true },
    { name: "% Q4", type: "percent", allow_edit: true },
    { name: "Deal size", type: "currency", allow_edit: true },
    { name: "CR1", type: "percent", default_value: 0.9, allow_edit: true },
    { name: "CR2", type: "percent", allow_edit: true },
    { name: "Cycle (ngày) cam kết", type: "number", allow_edit: true },
    { name: "Trạng thái", type: "single_select", config: opts(["Nháp", "Đã commit"], { "Đã commit": "committed" }), role: "trang_thai_commit", default_value: "Nháp", allow_edit: true },
    { name: "Ngày commit", type: "field_modified", config: { watch: ["Trạng thái"] }, description: "Ngày đổi Trạng thái lần cuối (lúc commit)." },
    { name: "Lý do sửa sau commit", type: "text", role: "ly_do_sua", allow_edit: true, description: "Manager ghi khi sửa kế hoạch đã commit." },
    ...[1, 2, 3, 4].flatMap((q): DefaultColumn[] => [
      { name: `KPI Q${q}`, type: "formula", config: { formula: `=[KPI tổng]*[% Q${q}]`, result_type: "number" } },
      { name: `Goal Q${q}`, type: "formula", config: { formula: `=[Goal]*[% Q${q}]`, result_type: "number" } },
    ]),
    { name: "Số deal cần thắng", type: "formula", config: { formula: '=IF([Deal size]=0,"",[KPI tổng]/[Deal size])', result_type: "number" } },
    { name: "Lead cần nhận", type: "formula", config: { formula: '=IF([CR1]*[CR2]=0,"",[Số deal cần thắng]/([CR1]*[CR2]))', result_type: "number" } },
    // Progress: the revenue of THIS row's person (not the reader's), from "Doanh thu theo người" by the day the money arrived (module4 6, 4.6A2).
    { name: "Đã đạt", type: "formula", config: { formula: PROGRESS("DATE([Năm],1,1)", "DATE([Năm]+1,1,1)"), result_type: "number" }, description: "Doanh thu của người trong năm, theo ngày tiền về." },
    { name: "Còn thiếu", type: "formula", config: { formula: "=MAX([KPI tổng]-[Đã đạt],0)", result_type: "number" } },
    { name: "% đạt", type: "formula", config: { formula: '=IF([KPI tổng]=0,"",[Đã đạt]/[KPI tổng])', result_type: "percent" } },
    { name: "KPI quý này", type: "formula", config: { formula: '=IF([Năm]<>YEAR(TODAY()),"",IF(QUARTER(TODAY())=1,[KPI Q1],IF(QUARTER(TODAY())=2,[KPI Q2],IF(QUARTER(TODAY())=3,[KPI Q3],[KPI Q4]))))', result_type: "number" } },
    { name: "Đã đạt quý này", type: "formula", config: { formula: `=IF([Năm]<>YEAR(TODAY()),"",${PROGRESS_BODY(QUARTER_OF_TODAY, `EDATE(${QUARTER_OF_TODAY},3)`)})`, result_type: "number" } },
    { name: "% đạt quý này", type: "formula", config: { formula: '=IF(OR([KPI quý này]="",[KPI quý này]=0),"",[Đã đạt quý này]/[KPI quý này])', result_type: "percent" } },
  ],
};


// ------------------------------------------------------------------------------------------------
// Tiền về, Đợt thanh toán, Sổ com (module4 7): payments and commission by instalment. Rows are written by the payment commands (module4 7.4).
// ------------------------------------------------------------------------------------------------

const SOURCE = opts(["Tay", "AI", "API", "Automation"]);
// The instalment tables carry no cap on the cell: they have no service group of their own, and only the commands write them, after `assertComCap` / `assertComTotal`
// (participants.ts) chose the cap by the deal group (module4 mục 9, PS has `Trần chia PS`, not `Tỉ lệ SoE`).
const withoutCap = (attrs: Record<string, unknown>[]) => attrs.map(({ cap_param: _p, cap_role: _b, ...a }) => a);
const COM_ONLY = { attrs: [{ key: "ty_le_com", label: "% com", kind: "percent", default: 0 }] };
const PEOPLE_ATTRS = { ...DEALS.columns.find((c) => c.name === PEOPLE)!.config!, attrs: withoutCap((DEALS.columns.find((c) => c.name === PEOPLE)!.config as { attrs: Record<string, unknown>[] }).attrs) };

/** The bank transfers (module4 7.3a). Manager only: the key column of the split lock is never filled, so a member reads no row. */
const RECEIPTS: DefaultTable = {
  name: "Tiền về",
  kind: "shared",
  role_set: "receipts",
  member_permission: "view",
  split: { columns: ["Người xem"], primary: "Người xem" },
  columns: [
    { name: "Ngày nhận", type: "date", role: "ngay_nhan", required: true },
    { name: "Số tiền (gồm VAT)", type: "currency", role: "so_tien", required: true },
    { name: "Tên đơn vị trả", type: "text", role: "nguoi_tra" },
    { name: "Số tài khoản", type: "text", role: "so_tai_khoan" },
    { name: "Ngân hàng", type: "text", role: "ngan_hang" },
    { name: "Nội dung chuyển khoản", type: "long_text", role: "noi_dung" },
    { name: "Nguồn nhập", type: "single_select", config: SOURCE, role: "nguon_nhap", default_value: "Tay" },
    { name: "Đã kiểm", type: "checkbox", role: "da_kiem" },
    { name: "Người xem", type: "user", hidden: true, description: "Luôn để trống: bảng chỉ Manager đọc." },
  ],
  late_columns: [
    { name: "Đợt", type: "relation", config: { target_table: DOT_TABLE, multiple: true }, role: "dot" },
    { name: "Đã phân bổ", type: "rollup", config: { relation: "Đợt", target_column: "Số tiền nhận (gồm VAT)", fn: "sum" } },
    { name: "Còn lại", type: "formula", config: { formula: "=[Số tiền (gồm VAT)]-[Đã phân bổ]", result_type: "number" } },
    { name: "Trạng thái", type: "formula", config: { formula: '=IF([Đã phân bổ]=0,"Chưa ghép",IF([Còn lại]>0,"Ghép một phần","Đã ghép"))', result_type: "text" } },
  ],
};

/** One row per instalment of a contract (module4 7.2). */
const PAYMENTS: DefaultTable = {
  name: DOT_TABLE,
  kind: "shared",
  role_set: "payments",
  member_permission: "view",
  split: { columns: [PEOPLE], primary: PEOPLE },
  columns: [
    { name: "Pháp nhân", type: "text", role: "phap_nhan" },
    { name: "Mã số thuế", type: "text", role: "ma_so_thue" },
    { name: "Số hợp đồng", type: "text", role: "so_hop_dong" },
    { name: "Đợt số", type: "number", role: "dot_so" },
    { name: "Mã ngoài", type: "text", role: "ma_ngoai", hidden: true, description: "Mã đợt do hệ thống ngoài đặt (`nguồn:mã`). Hệ thống ghi khi lệnh thanh toán nhận `external_id`; dùng để gọi lại không sinh đợt trùng." },
    { name: "Số tiền dự kiến (chưa VAT)", type: "currency", role: "so_tien_du_kien", required: true },
    { name: "Hạn", type: "date", role: "han", required: true },
    { name: "Ngày tiền về", type: "date", role: "ngay_tien_ve" },
    { name: "Số tiền về (chưa VAT)", type: "currency", role: "so_tien_ve" },
    { name: "Số tiền nhận (gồm VAT)", type: "currency", role: "so_tien_nhan" },
    { name: "Tiền về", type: "relation", config: { target_table: "Tiền về", multiple: false }, role: "tien_ve" },
    { name: "Chia com đợt này", type: "user", config: COM_ONLY, role: "chia_com_dot", layer: "role", layer_roles: ["manager"] },
    {
      name: "Trạng thái",
      type: "formula",
      config: { formula: '=IF([Ngày tiền về]<>"",IF([Số tiền về (chưa VAT)]<[Số tiền dự kiến (chưa VAT)],"Về thiếu","Đã về"),IF([Hạn]="","Chưa đến hạn",IF([Hạn]<TODAY(),"Quá hạn",IF([Hạn]-TODAY()<=7,"Sắp đến hạn","Chưa đến hạn"))))', result_type: "text" },
    },
    { name: "Kỳ ghi nhận", type: "date", role: "ky_ghi_nhan", hidden: true, description: "Chỉ có khi tiền về có ngày thuộc tháng đã chốt (Về muộn): tháng đang mở mà đợt được ghi nhận. Hệ thống đặt." },
    { name: "Kỳ", type: "formula", config: { formula: '=IF([Kỳ ghi nhận]<>"",[Kỳ ghi nhận],IF([Ngày tiền về]="","",DATE(YEAR([Ngày tiền về]),MONTH([Ngày tiền về]),1)))', result_type: "date" }, role: "ky" },
    { name: "Về muộn", type: "formula", config: { formula: '=IF([Kỳ ghi nhận]<>"","Về muộn","")', result_type: "text" } },
    { name: PEOPLE, type: "user", config: PEOPLE_ATTRS, role: "nguoi_tham_gia" },
    { name: "Nguồn nhập", type: "single_select", config: SOURCE, role: "nguon_nhap", default_value: "Tay" },
    { name: "Đã kiểm", type: "checkbox", role: "da_kiem" },
    // One value per reader: the person's share of the instalment, for the revenue and forecast of their Index (module4 5, 10.3).
    { name: "% doanh thu của tôi", type: "formula", config: { formula: `=ATTR([${PEOPLE}], ME(), "% doanh thu")`, result_type: "percent" }, hidden: true, description: "% doanh thu của người xem trong đợt (công thức dùng ME và ATTR)." },
    { name: "Doanh thu tính cho tôi", type: "formula", config: { formula: "=[Số tiền về (chưa VAT)]*[% doanh thu của tôi]", result_type: "number" }, description: "Số tiền về (chưa VAT) × % doanh thu của mình. Mỗi người một giá trị." },
    { name: "Chờ về tính cho tôi", type: "formula", config: { formula: '=IF([Ngày tiền về]="",[Số tiền dự kiến (chưa VAT)]*[% doanh thu của tôi],0)', result_type: "number" }, description: "Phần của mình trong đợt chưa về (forecast đã ký, chờ tiền về)." },
  ],
  late_columns: [
    { name: "Deal", type: "relation", config: { target_table: "Deals", multiple: false }, role: "deal", required: true },
    { name: "Loại deal", type: "lookup", config: { relation: "Deal", target_column: "Loại deal" }, hidden: true },
  ],
};

/** A `Tạm tính` line holding a `Com cố định` is a fixed commission per deal (POD Express); the others are computed from the com sale. */
export const LEDGER_COM = '=IF([Trạng thái]="Tạm tính",IF([Com cố định]<>"",[Com cố định],IF([Com sale]="","",[Com sale]*[% com])),[Com cố định])';
/** One row per person per instalment (module4 7.3). `Tạm tính` rows are formulas; closed and adjusted rows keep a fixed amount in `Com cố định`. */
const LEDGER: DefaultTable = {
  name: "Sổ com",
  kind: "shared",
  role_set: "ledger",
  member_permission: "view",
  split: { columns: ["Người"], primary: "Người" },
  columns: [
    { name: "Người", type: "user", role: "nguoi", required: true },
    // One value per reader: true on the line of the person named in `Người`, so "của tôi" sums only the reader's own lines.
    { name: "Của tôi", type: "formula", config: { formula: "=ISME([Người])", result_type: "checkbox" }, hidden: true },
    { name: "Đợt", type: "relation", config: { target_table: DOT_TABLE, multiple: false }, role: "dot", required: true },
    { name: "Deal", type: "relation", config: { target_table: "Deals", multiple: false }, role: "deal" },
    { name: "Kỳ của đợt", type: "lookup", config: { relation: "Đợt", target_column: "Kỳ" }, role: "ky_dot" },
    { name: "Kỳ ghi nhận", type: "date", role: "ky_ghi_nhan", hidden: true, description: "Dòng Điều chỉnh: tháng đang mở mà khoản điều chỉnh được ghi vào. Bỏ trống thì theo kỳ của đợt." },
    { name: "Kỳ", type: "formula", config: { formula: '=IF([Kỳ ghi nhận]<>"",[Kỳ ghi nhận],[Kỳ của đợt])', result_type: "date" }, role: "ky" },
    { name: "Số tiền về", type: "lookup", config: { relation: "Đợt", target_column: "Số tiền về (chưa VAT)" } },
    { name: "Tỉ lệ com sale", type: "lookup", config: { relation: "Deal", target_column: "Tỉ lệ com sale" } },
    { name: "Com sale", type: "formula", config: { formula: '=IF([Tỉ lệ com sale]="","",[Số tiền về]*[Tỉ lệ com sale])', result_type: "number" } },
    { name: "% com", type: "percent", role: "ty_le_com" },
    { name: "Com cố định", type: "currency", role: "com_co_dinh", description: "Số cứng của dòng Đã chốt / Điều chỉnh." },
    { name: "Trạng thái", type: "single_select", config: opts(["Tạm tính", "Đã chốt", "Điều chỉnh"], { "Tạm tính": "ledger_temp", "Đã chốt": "ledger_closed", "Điều chỉnh": "ledger_adjust" }), role: "trang_thai_com", default_value: "Tạm tính" },
    { name: "Com", type: "formula", config: { formula: LEDGER_COM, result_type: "number" }, role: "com", description: "Dòng Tạm tính: Com cố định nếu có (com cố định theo deal), không thì Com sale × % com. Dòng Đã chốt, Điều chỉnh: Com cố định." },
    { name: "Lý do", type: "text", role: "ly_do" },
    { name: "Com đã nhận", type: "formula", config: { formula: '=IF(OR([Trạng thái]="Đã chốt",[Trạng thái]="Điều chỉnh"),IF([Com]="",0,[Com]),0)', result_type: "number" }, description: "Com của dòng đã chốt hoặc điều chỉnh (Deals cộng cột này)." },
    { name: "Com tạm tính", type: "formula", config: { formula: '=IF([Trạng thái]="Tạm tính",IF([Com]="",0,[Com]),0)', result_type: "number" }, description: "Com của dòng Tạm tính (Deals cộng cột này)." },
    { name: "Com đã nhận của tôi", type: "formula", config: { formula: "=IF([Của tôi]=TRUE,[Com đã nhận],0)", result_type: "number" }, hidden: true, description: "Com đã nhận nếu dòng là của người đọc (Deals cộng cột này cho cột \"của tôi\")." },
    { name: "Com tạm tính của tôi", type: "formula", config: { formula: "=IF([Của tôi]=TRUE,[Com tạm tính],0)", result_type: "number" }, hidden: true, description: "Com tạm tính nếu dòng là của người đọc." },
  ],
};

/**
 * One row per person per paid instalment (design module4 4.6A2, "Thêm vì hệ thống cần"): the revenue of ONE named person, the same for every reader. The formulas
 * of the Index are per reader, so they cannot say "the revenue of Nam" on Nam's Probation KPI row when a Manager reads it. Rows are written by `payment.confirm`
 * (one per person with `% doanh thu` > 0) and removed by `payment.unconfirm`. The paid amount and the date are looked up from the instalment, so a frozen period freezes them.
 */
export const REVENUE_DEAL_TYPE: DefaultColumn = { name: "Loại deal", type: "lookup", config: { relation: "Deal", target_column: "Loại deal" }, hidden: true, description: "Loại deal của deal (để Index cá nhân chia doanh thu theo nhóm)." };
const REVENUE: DefaultTable = {
  name: "Doanh thu theo người",
  kind: "shared",
  role_set: "revenue",
  member_permission: "view",
  split: { columns: ["Người"], primary: "Người" },
  columns: [
    { name: "Người", type: "user", role: "nguoi", required: true },
    { name: "Đợt", type: "relation", config: { target_table: DOT_TABLE, multiple: false }, role: "dot", required: true },
    { name: "Deal", type: "relation", config: { target_table: "Deals", multiple: false }, role: "deal" },
    REVENUE_DEAL_TYPE,
    { name: "Ngày tiền về", type: "lookup", config: { relation: "Đợt", target_column: "Ngày tiền về" }, role: "ngay_tien_ve" },
    { name: "Số tiền về", type: "lookup", config: { relation: "Đợt", target_column: "Số tiền về (chưa VAT)" } },
    { name: "% doanh thu", type: "percent", role: "ty_le_dt", description: "Phần doanh thu của người trong đợt, chép từ Người tham gia lúc xác nhận tiền về." },
    { name: "Doanh thu", type: "formula", config: { formula: '=IF([Số tiền về]="",0,[Số tiền về]*[% doanh thu])', result_type: "number" }, role: "doanh_thu_nguoi", description: "Số tiền về (chưa VAT) × % doanh thu." },
  ],
};

/** The built-in default set, in dependency order: a table that a formula reads is made before it. */
export const BUILTIN_DEFAULT_SET: DefaultTable[] = [PARAMS, POLICY, RECEIPTS, PAYMENTS, DEALS, REVENUE, INDEX, KPI, LEDGER];
