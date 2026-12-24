// Each row can start independently. Insert new steps in teaching order in
// their own versioned row, even if they belong to an existing chapter.
export const chapters = [
  ['1.8.0', '拖入与整理', ['drop', 'sort']],
  ['1.8.0', '图文粘贴', ['copy', 'paste', 'result']],
  ['1.8.0', '原位编辑', ['edit', 'insert', 'resize']],
  ['1.8.1', '图片与公式', ['movePhoto', 'zoomFormula', 'moveFormula']],
  ['1.8.0', '原位编辑', ['read']],
  ['1.8.0', '标记与心得', ['mark', 'memo']],
  ['1.8.9', '标记与心得', ['inlineMemo']],
  ['1.8.0', '标记与心得', ['notebook', 'search']],
  ['1.8.0', '分栏对照', ['split', 'choose']],
  ['1.8.1', '分栏对照', ['nest', 'route']],
  ['1.8.0', '分栏对照', ['swap']],
  ['1.8.0', '阅读与导出', ['preferences', 'export']],
] as const
export type Step = (typeof chapters)[number][2][number]
export const lessons = chapters.flatMap(([version, title, steps]) =>
  steps.map((step) => ({ version, title, step })),
)

const compare = new Intl.Collator('en', { numeric: true }).compare
const valid = (v: string) => /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(v)
export function tourPlan(
  seen: string,
  current: string,
  entries: readonly { version: string; step: Step }[] = lessons,
): Step[] {
  if (!valid(current)) return []
  return entries
    .filter(({ version: v }) => (!valid(seen) || compare(v, seen) > 0) && compare(v, current) <= 0)
    .map(({ step }) => step)
}
