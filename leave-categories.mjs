// Published query categories contain labels only. Entitlements come from the private report.
export const applicationTypes = ['婚假', '喪假', '產假', '流產產假', '產檢假', '陪產檢及陪產假', '家庭照顧假', '普通傷病假', '事假', '公假', '生理假', '公傷病假', '安胎休養', '事假（親自照顧家庭成員）', '育嬰留職停薪', '謀職假', '加班補休'];
export const ambiguousLabels = new Set(['公喪假','產假(產檢假)','產假（產檢假）','其他假期','育嬰假','產假育嬰假','公喪婚產假']);
export const reportCategories = new Set(['特休', '特別休假', '病假', '假別待核', ...applicationTypes, ...ambiguousLabels]);
export function isCreditableLeave(category) {
  return reportCategories.has(category) && category !== '其他假期' && category !== '假別待核';
}
export const monthlyCategories = ['特休','病假','事假','公喪假','產假育嬰假','其他假期'];
const dayFormat = new Intl.NumberFormat('zh-TW', {maximumFractionDigits:5});
export function eightHourDays(minutes) {
  return Number.isSafeInteger(minutes) ? dayFormat.format(minutes / 480) + ' 天' : minutes || '待核對';
}

export function usesPersonalLeaveDay(type) {
  return /時薪|非全職|兼職|部分工時|部份工時|工讀|\bPT\b/i.test(type);
}

export function annualBalanceDays(row, key, useMinutes) {
  const snapshot = row.leave;
  const annual = row.leaveRegister?.annual;
  const value = (useMinutes ? snapshot : annual)?.[key];
  if (!usesPersonalLeaveDay(row.type)) return useMinutes ? eightHourDays(value)
    : value == null ? '待核對' : dayFormat.format(value) + ' 天';
  const samePeriod = annual && (!useMinutes || (annual.start === snapshot?.start && annual.asOf === snapshot?.asOf));
  const days = samePeriod ? annual[key] : null;
  if (days === 0 || (days == null && value === 0)) return '0 天';
  const agreementAt = date => row.monthlyHistory?.find(item => item.month === date?.slice(0,7))?.contractMinutes;
  if (!agreementAt((useMinutes ? snapshot : annual)?.asOf)) return '待填約定工時';
  if (typeof value === 'string') return value;
  if (Number.isFinite(days)) return dayFormat.format(days) + ' 天';
  const openingMinutes = agreementAt(snapshot?.start);
  return useMinutes && Number.isSafeInteger(value) && openingMinutes > 0
    ? dayFormat.format(value / openingMinutes) + ' 天' : '待核對';
}
