// Published query categories contain labels only. Entitlements come from the private report.
export const applicationTypes = ['婚假', '喪假', '產假', '產檢假', '陪產檢及陪產假', '家庭照顧假', '普通傷病假', '事假', '公假', '生理假', '公傷病假', '安胎休養', '事假（親自照顧家庭成員）', '育嬰留職停薪'];
export const ambiguousLabels = new Set(['公喪假','產假(產檢假)','產假（產檢假）','其他假期','育嬰假','產假育嬰假','公喪婚產假']);
export const reportCategories = new Set(['特休', '特別休假', '病假', '假別待核', ...applicationTypes, ...ambiguousLabels]);
