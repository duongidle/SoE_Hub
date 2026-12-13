/** The cap of the total `% com` of a deal's people: the value of the column with this role in the deal row (formula `Trần % com`, module4 mục 9). Since 13/12/2026: 100% of the com sale, PS `Trần chia PS`. */
export const COM_CAP_ROLE = "tran_com";
/** The policy minimum of the total `% com` (the parameter `Tỉ lệ SoE`): a warning, never a block (module4 4.5, 9). Read through the role `com_toi_thieu` of the deal row. */
export const COM_CAP_PARAM = "Tỉ lệ SoE";
export const COM_MIN_ROLE = "com_toi_thieu";
/** `% com SoE theo Request`: the total % com of SoE the BC fixed in the request (module4 4.1 mục 17f). Empty: no comparison. */
export const COM_REQUEST_ROLE = "request_com_pct";
/** The text column of the deal that shows the two warnings (Manager layer). */
export const COM_WARN_ROLE = "canh_bao_com";
/** POD Express: a fixed commission per deal (module4 9). The deal column with this role holds the amount (formula of the template), the parameter holds the figure. */
export const COM_FIXED_ROLE = "com_co_dinh_deal";
export const COM_FIXED_PARAM = "Com POD Express";
/** The reason written on the ledger line of the fixed commission: how a second confirmation finds that the line exists. */
export const COM_FIXED_REASON = "Com cố định theo deal";

const EPS = 1e-9;
/**
 * The two warnings on the % com of a deal or of one instalment (module4 4.5): below the policy minimum, or different from `% com SoE theo Request`.
 * The one place that decides it for the commands; the deal column `Cảnh báo com` states the same rule as a formula of the template.
 */
export function comWarnings(total: number, min: number | null, request: number | null): { below_min: boolean; request_mismatch: boolean } {
  return { below_min: min !== null && total < min - EPS, request_mismatch: request !== null && Math.abs(total - request) > EPS };
}
