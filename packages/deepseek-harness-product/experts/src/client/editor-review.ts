/* oxlint-disable -- Imported community source keeps its upstream style. */
import type { CatalogSnapshot, CustomExpertInput } from "../expert-contract.ts";
import { customError } from "../expert-contract.ts";
import type { AgencyCatalogRemote } from "./remote.ts";
import { ExpertError } from '../expert-error.ts';

/** 冲突核对使用同一修订号的名册与正文，避免给旧正文配上新修订号。 */
export interface EditorReview {
  catalog: CatalogSnapshot;
  expert?: CustomExpertInput;
}
export async function loadEditorReview(
  remote: AgencyCatalogRemote,
  slug: string | undefined,
  locale: "zh" | "en",
  signal?: AbortSignal,
): Promise<EditorReview> {
  signal?.throwIfAborted();
  const before = await remote.getCatalog(false, signal);
  if (!before.ok) throw before.error;
  if (slug === undefined || !before.value.experts.some(item => item.slug === slug && item.custom))
    return { catalog: before.value };
  signal?.throwIfAborted();
  const expert = await remote.getCustomExpert(slug, signal);
  if (!expert.ok) throw expert.error;
  signal?.throwIfAborted();
  const after = await remote.getCatalog(false, signal);
  if (!after.ok) throw after.error;
  signal?.throwIfAborted();
  if (before.value.revision !== after.value.revision) throw customError("conflict", locale);
  return { catalog: after.value, expert: expert.value };
}

/** 用户核对后选择内容；这里只准备下一次保存，不自动写入或恢复已删除记录。 */
export function continueEditorReview(review: EditorReview, draft: CustomExpertInput, useLatest: boolean) {
  if (useLatest && review.expert === undefined) throw new ExpertError("No current expert to load", 'EXPERT_UNAVAILABLE');
  const { slug, ...content } = draft;
  const keptDraft = review.expert === undefined ? content : draft;
  return {
    expert: useLatest ? review.expert! : keptDraft,
    enabled: review.expert?.slug !== undefined && review.catalog.enabled.includes(review.expert.slug),
    revision: review.catalog.revision,
  };
}
