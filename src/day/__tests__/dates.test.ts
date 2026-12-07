import { dateStripPage, dateStripRange, isInDateStrip, offsetDay } from '../dates';

test.each([
  ['2026-12-07', '2025-12-07', '2027-12-07'],
  ['2027-03-01', '2026-03-01', '2028-03-01'],
  ['2028-02-29', '2027-02-28', '2029-02-28'],
])('今日が %s のとき、日付の帯の両端を含めて前後1年を送れる', (today, first, last) => {
  const range = dateStripRange(today);
  expect(range).toEqual({ first, last });
  expect(isInDateStrip(first, range)).toBe(true);
  expect(isInDateStrip(last, range)).toBe(true);
  expect(isInDateStrip(offsetDay(first, -1), range)).toBe(false);
  expect(isInDateStrip(offsetDay(last, 1), range)).toBe(false);

  const pages = Array.from({ length: 109 }, (_, index) => dateStripPage(today, index - 54, range));
  const reachable = pages.filter(page => page.days.length);
  const days = reachable.flatMap(page => page.days);
  expect(days[0]).toBe(first);
  expect(days.at(-1)).toBe(last);
  expect(days.every((day, index) => day === offsetDay(first, index))).toBe(true);
  expect(reachable[0]).toMatchObject({ canGoBack: false, canGoForward: true });
  expect(reachable.at(-1)).toMatchObject({ canGoBack: true, canGoForward: false });
});
