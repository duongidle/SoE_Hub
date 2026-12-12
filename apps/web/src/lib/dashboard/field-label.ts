/** Labels of the role fields (`role:<key>`) a chart can point at, so a data table never prints the internal key. Same words as the role list of module 4. */
const ROLE_LABELS: Record<string, string> = {
  doanh_thu: "Doanh thu", doanh_thu_duoc_tinh: "Doanh thu được tính", loai_deal: "Loại deal", ngay_bat_dau: "Ngày bắt đầu", ngay_chot: "Ngày chốt",
  ngay_du_kien_chot: "Ngày dự kiến chốt", trang_thai: "Trạng thái", ma_deal: "Mã deal", ten_cong_ty: "Tên công ty", gia_tri_hop_dong: "Giá trị hợp đồng",
  da_thu: "Đã thu", nguon_lead: "Nguồn lead", han: "Hạn", so_tien_du_kien: "Số tiền dự kiến", so_tien_ve: "Số tiền về", ngay_tien_ve: "Ngày tiền về",
  com: "Com", ky: "Kỳ", nguoi: "Người", thang: "Tháng", nguoi_tham_gia: "Người tham gia",
};

/** A column or metric name for people: `role:doanh_thu_duoc_tinh` becomes "Doanh thu được tính"; anything else is kept. */
export function fieldLabel(name: string): string {
  if (!name.startsWith("role:")) return name;
  const key = name.slice(5);
  return ROLE_LABELS[key] ?? key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}
