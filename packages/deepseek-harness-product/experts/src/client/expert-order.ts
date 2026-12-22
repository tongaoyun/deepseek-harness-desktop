/* oxlint-disable -- Imported community source keeps its upstream style. */
import { resolveContentCategory } from '@deepseek-harness/product/content-categories'
import { type ExpertView } from './catalog.ts'
import { EXPERT_DIVISION_ORDER, localizedExpertName } from '../names.ts'

interface ExpertGroup<T extends ExpertView> {
  readonly division: string
  readonly divisionZh: string
  readonly experts: T[]
}


/** 按当前语言比较专家显示名，供设置页和菜单分组排序。 */
export function compareExpertName(
  a: { readonly name: string; readonly nameEn: string },
  b: { readonly name: string; readonly nameEn: string },
  active: 'zh' | 'en',
): number {
  return localizedExpertName(a, active).localeCompare(localizedExpertName(b, active), active)
}

export function groupByDivision<T extends ExpertView>(list: ReadonlyArray<T>, active: 'zh' | 'en'): ExpertGroup<T>[] {
  const groups = new Map<string, T[]>()
  for (const e of list) {
    const division = resolveContentCategory(e.division).id
    const arr = groups.get(division) ?? []
    arr.push(e)
    groups.set(division, arr)
  }
  return EXPERT_DIVISION_ORDER.filter((d) => groups.has(d)).map((d) => ({
    division: d,
    divisionZh: resolveContentCategory(d).zh,
    experts: (groups.get(d) ?? []).slice().sort((a, b) => compareExpertName(a, b, active)),
  }))
}

/** 目录分类筛选值：空值表示全部，企业分类按业务流程排列。 */
export function expertDivisionFilterValues(): string[] {
  return ['', ...EXPERT_DIVISION_ORDER]
}

/** 将已启用专家稳定地移到前面，两组内部顺序不变且不修改输入数组。 */
export function sortExpertsByEnabled<T extends { readonly slug: string }>(
  list: ReadonlyArray<T>,
  enabled: ReadonlySet<string>,
): T[] {
  const active: T[] = []
  const inactive: T[] = []
  for (const expert of list) {
    if (enabled.has(expert.slug)) active.push(expert)
    else inactive.push(expert)
  }
  return [...active, ...inactive]
}

/** 按首次进入设置页时保存的顺序排列；不在单项启停后重新排序。 */
export function sortExpertsByOrder<T extends { readonly slug: string }>(
  list: ReadonlyArray<T>,
  order: ReadonlyArray<string>,
): T[] {
  const positions = new Map(order.map((slug, index) => [slug, index]))
  return list.slice().sort((left, right) => {
    const leftPosition = positions.get(left.slug) ?? Number.MAX_SAFE_INTEGER
    const rightPosition = positions.get(right.slug) ?? Number.MAX_SAFE_INTEGER
    return leftPosition - rightPosition
  })
}
