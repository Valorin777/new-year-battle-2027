const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const rules = new Intl.PluralRules('ru-RU');
export const formatNumber = (n: number) => numberFormat.format(Number.isFinite(n) ? n : 0);
export function plural(n: number, forms: readonly [string, string, string]): string;
export function plural(n: number, one: string, few: string, many: string): string;
export function plural(n: number, first: string | readonly [string, string, string], few?: string, many?: string): string {
  const forms = typeof first === 'string' ? [first, few!, many!] : first;
  const category = rules.select(Math.abs(n));
  return forms[category === 'one' ? 0 : category === 'few' || category === 'other' ? 1 : 2];
}
export const counted = (n: number, one: string, few: string, many: string) => `${formatNumber(n)} ${plural(n, one, few, many)}`;
export const points = (n: number) => counted(n, 'балл', 'балла', 'баллов');
export const seconds = (n: number) => counted(n, 'секунда', 'секунды', 'секунд');
export const words = (n: number) => counted(n, 'слово', 'слова', 'слов');
export const teams = (n: number) => counted(n, 'команда', 'команды', 'команд');
export const captains = (n: number) => counted(n, 'капитан', 'капитана', 'капитанов');
export const questions = (n: number) => counted(n, 'задание', 'задания', 'заданий');
