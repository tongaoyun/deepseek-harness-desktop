import { CONTENT_CATEGORIES, resolveContentCategory } from '@deepseek-harness/product/content-categories';
import { zh, en, ja, es, fr, de, ru, pt } from "./client-locales.ts";
import * as React from "react";
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto';
import { assertNever } from '@deepseek-ai/dsh-util-values';
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol';
import type { Translate, SkillMethod, SkillInput, SkillOutput, ModalProps, SectionProps, ViewProps, Filters, ClientContext, ManagerSnapshot, Detail, TrashItem } from './client-types.ts';
import type { SkillView, RootView, SkillRoot, CodedError, ImportResult, Diagnostic } from './types.ts';
type SearchSkill = Partial<SkillView> & {kindLabel?: string; statusLabel?: string; rootKey?: string; rootLabel?: string};
type UploadFile = File & {_dssmPath?: string};
type UploadSelection = {kind: string; name: string; files: UploadFile[]; count: number; size: number; error?: never};
type SelectionResult = UploadSelection | {error: Diagnostic};
type ResultParams = object | ((t: Translate) => object);
type ResultMessage = {ok: boolean; warning?: boolean; scope?: string} & (
  | {kind: 'message'; key: string; params?: ResultParams}
  | {kind: 'failure'; cause: unknown; key?: string}
  | {kind: 'import'; value: ImportResult}
);
type ConfirmModal = {type: 'trash-confirm'; root: string; name: string; workspace?: string} | {type: 'delete-confirm'; id: string; name: string};
type ModalState = 'detail' | 'import' | ConfirmModal | null;
type WriteTarget = Extract<SkillInput<SkillMethod>, { target: object }>['target'];
type DetailRead = { target: SkillInput<'readDetail'>['target']; loading: boolean; value?: Detail; error?: unknown };
import { createRepositoryUI } from "./repository-ui.ts";
import { createDestinationKit, defaultDestination, destinationPayload, destinationReady, destinationCss, type DestinationValue } from "./destination-picker.ts";
import { createSourceSelect } from "./source-select.ts";
import { createSkillApi, TYPERT_REMOTE } from "./remote-client.ts";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import { Input, Button as PrimitiveButton, Modal as PrimitiveModal, SegmentedTabs, StateDot, Switch, IconChevronDownOutlineRegular, IconEllipsisOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular, IconRefreshOutlineRegular, IconUnarchiveOutlineRegular, IconFolderCloseRegular, IconGlobeOutlineRegular, IconBrowseOutlineRegular, focusWithoutRing, fileSizeText, type SegmentedTab } from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {} from "@deepseek-ai/dsh-client-ui-workspace/client";
import { SkillBody } from "./skill-body.ts";
import { useRetryFocus } from './retry-focus.ts';

// dsh-skills-manager client half：按全局与项目作用域切换的多 Agent Skills 管理面板。
    var react = React;
    var h = react.createElement;
    const NS = "skills-manager";
    declare module "@deepseek-ai/dsh-client-ui-slots/client" {
      interface LocaleNamespaceMap { "skills-manager": string }
    }

    const DICT = { zh, en, ja, es, fr, de, ru, pt };

function createSkillsPage(localeService: ClientContext["locale"]) {
    var SourceSelect = createSourceSelect(react);
    var destinationKit = createDestinationKit({ react, SourceSelect, translateError });
    var DestinationPicker = destinationKit.DestinationPicker;
    var CSS = destinationCss + `.dssm-library-panel{display:flex;flex-direction:column;gap:14px}.dssm-sources{display:flex;flex-direction:column;gap:9px}.dssm-scope-tabs{display:grid!important;box-sizing:border-box!important;width:100%;height:32px!important;min-height:32px!important;max-height:32px!important;padding:2px!important;border-radius:var(--dsw-radius-sm,8px)!important;border:0.5px solid var(--dsw-alias-border-l2)!important;background:var(--dsw-alias-bg-layer-1)!important}.dssm-scope-tabs>span[aria-hidden="true"],.dssm-scope-tabs>[class*="indicator"]{width:calc((100% - 4px)/4)!important;inset:2px auto 2px 2px!important;border-radius:6px!important;border:0.5px solid var(--dsw-alias-border-l3,rgba(255,255,255,.12))!important;background:var(--dsw-alias-bg-layer-3,rgba(255,255,255,.08))!important;box-shadow:none!important}.dssm-scope-tabs [role=tab]{display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:6px!important;height:28px!important;padding:0 12px!important;border-radius:6px!important;font-size:13px!important;line-height:20px!important;color:var(--dsw-alias-label-secondary)!important;text-align:center!important;box-sizing:border-box!important;transition:color 150ms ease!important}.dssm-scope-tabs [role=tab]:hover{color:var(--dsw-alias-label-primary)!important}.dssm-scope-tabs [role=tab][aria-selected="true"]{color:var(--dsw-alias-label-primary)!important;font-weight:600!important}.dssm-scope-tabs [role=tab] svg{flex:none;display:block}.dssm-source-head{display:flex;align-items:center;gap:8px;min-width:0;padding:8px 12px}.dssm-source-toggle{display:flex;align-items:center;gap:8px;flex:1;min-width:0;overflow:hidden;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}.dssm-source-toggle:focus-visible{outline:var(--dsw-focus-ring-width,1px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}.dssm-fold-chevron{flex:none;color:var(--dsw-alias-label-tertiary);transform:rotate(-90deg);transition:transform 160ms ease}.dssm-fold-chevron.is-open{transform:rotate(0deg)}@media (prefers-reduced-motion:reduce){.dssm-fold-chevron{transition:none}}.dssm-source-label{display:flex;align-items:center;gap:10px;min-width:0;flex:1}.dssm-skill-row{display:flex;align-items:center;gap:8px;margin:0;padding:11px 13px;border:0;border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);border-radius:0;background:transparent}.dssm-skill-copy{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}.dssm-skill-actions{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:nowrap}.dssm-skill-desc{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;line-height:18px}.dssm-icon-danger{color:var(--dsw-alias-state-error-primary,#ef7272)}.dssm-skill-row .dssm-name{font-size:14px;font-weight:650;color:var(--dsw-alias-label-primary,#eeeeee)}.dssm-skill-actions{display:flex;align-items:center;gap:8px;flex:none}.dssm-source{overflow:hidden;border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-xl,20px);background:transparent}.dssm-textarea{box-sizing:border-box;display:block;width:100%;min-height:160px;margin:0;padding:8px 12px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;resize:vertical}.dssm-textarea:focus,.dssm-textarea:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}.dssm-textarea[readonly]{resize:none}.dssm-source-title{font-size:14px;font-weight:650;white-space:nowrap;flex:none}.dssm-source-path{min-width:0;max-width:50%;margin-left:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:11px}.dssm-source-actions{display:flex;flex:none;align-items:center;gap:8px;margin-left:12px}.dssm-fallback{margin-top:4px;color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-section{box-sizing:border-box;display:flex;width:100%;min-width:0;padding:0 0 36px;container-type:inline-size;flex-direction:column;gap:16px;color:var(--dsw-alias-label-primary,#eeeeee);font-family:inherit}.dssm-feedback-links{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.dssm-feedback-links>span[data-mpi-check]{display:inline-flex;align-items:center}.dssm-desc{margin:12px 0 0;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:14px;line-height:22px}.dssm-actions{display:flex;flex-wrap:wrap;gap:8px;margin-left:0;flex:none}.dssm-upload-link:focus-visible,.dssm-file-remove:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary,#f2f2f2));outline-offset:2px}.dssm-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:center;gap:8px;min-height:24px;width:100%}.dssm-stat{min-width:0;text-align:center;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}.dssm-stat strong{margin-right:4px;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500}.dssm-filters{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;width:100%!important;min-width:0;box-sizing:border-box}.dssm-filter-actions{display:flex;align-items:center;gap:8px;flex:none;margin-left:auto}.dssm-filters .dssm-search{flex:1 1 0;min-width:160px;max-width:none}.dssm-filters .dssm-source-filter,.dssm-filters .dssm-status-filter,.dssm-filters .dssm-project-filter,.dssm-filters .dssm-menu-select-wrap,.dssm-filters span[class*="_root_"],.dssm-filters .dssm-source-select-menu,.dssm-filters .dssm-menu-select-trigger{width:auto!important;min-width:0!important;display:inline-flex!important;flex:none}.dssm-field .dssm-menu-select-wrap,.dssm-destination-pair .dssm-menu-select-wrap,.dssm-destination-pair span[class*="_root_"]{display:flex!important;width:100%!important;min-width:0!important;height:auto!important;padding:0!important;margin:0!important;border:0!important;background:transparent!important}.dssm-destination-pair .dssm-menu-select-trigger,.dssm-form .dssm-menu-select-trigger{display:flex!important;width:100%!important;height:36px!important;border-radius:var(--dsw-radius-md,10px)!important;padding:0 12px!important;box-sizing:border-box!important}.dssm-source-select-menu{min-width:130px;max-width:280px}.dssm-menu-select-trigger{display:inline-flex;align-items:center;justify-content:space-between;gap:6px;height:32px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;user-select:none;width:max-content;min-width:8em;transition:border-color 120ms ease,background 120ms ease}.dssm-menu-select-trigger:hover:not(:disabled){border-color:var(--dsw-alias-border-l3,#555)}.dssm-menu-select-trigger.is-open,.dssm-menu-select-trigger:focus-visible{border-color:var(--dsw-alias-brand-primary)!important;outline:var(--dsw-focus-ring-width,1px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary))!important;outline-offset:0!important}.dssm-menu-select-trigger:disabled{opacity:.5;cursor:default}.dssm-menu-select-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;text-align:left}.dssm-menu-select-arrow{color:var(--dsw-alias-label-secondary);flex-shrink:0;margin-left:4px;transition:transform 150ms ease}.dssm-menu-select-trigger[aria-expanded=true] .dssm-menu-select-arrow{transform:rotate(180deg)}.dssm-count{color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;white-space:nowrap;flex:none}.dssm-name{overflow-wrap:anywhere;font-size:13px;font-weight:570}.dssm-note{overflow-wrap:anywhere;margin-top:2px;color:var(--dsw-alias-label-secondary,#b9b9b9);font-size:11px;line-height:17px}.dssm-enabled{color:var(--dsw-alias-state-success-primary,#51b976);font-size:12px;white-space:nowrap}.dssm-disabled{color:var(--dsw-alias-state-warn-primary,#d49245);font-size:12px;white-space:nowrap}.dssm-shadowed{color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;white-space:nowrap}.dssm-trash-count{padding:2px 7px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));color:var(--dsw-alias-label-secondary,#b9b9b9);font-size:11px}.dssm-empty{padding:25px 14px;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;text-align:center}.dssm-feedback{padding:9px 11px;border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-lg,16px);color:var(--dsw-alias-label-secondary,#b9b9b9);font-size:12px}.dssm-warning{border-color:var(--dsw-alias-state-warn-primary,#d49245);color:var(--dsw-alias-state-warn-primary,#d49245)}.dssm-error{border-color:var(--dsw-alias-state-error-primary,#ef7272);color:var(--dsw-alias-state-error-primary,#ef7272)}.dssm-form,.dssm-field,.dssm-detail-section{display:flex;flex-direction:column}.dssm-form{gap:12px}.dssm-detail{display:flex;flex-direction:column;gap:12px;min-width:0}.dssm-detail .dssm-desc{margin:0}.dssm-field{gap:6px}.dssm-label{font-size:12px;color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-detail-title{font-size:14px;line-height:22px;font-weight:650}.dssm-help{margin:0;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:11px;line-height:18px}.dssm-modal-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px}.dssm-hidden-input{display:none}.dssm-dropzone{box-sizing:border-box;display:flex;width:100%;min-height:170px;flex-direction:column;align-items:center;justify-content:center;gap:7px;padding:22px;border:1px dashed var(--dsw-alias-border-l3,#555555);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-secondary,#b9b9b9);transition:border-color 180ms ease,background 180ms ease}.dssm-dropzone:hover,.dssm-dropzone-active{border-color:var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary,#f2f2f2));background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}.dssm-dropzone-title{color:var(--dsw-alias-label-primary,#eeeeee);font-size:14px;font-weight:620}.dssm-dropzone-copy{font-size:12px;line-height:18px;text-align:center}.dssm-upload-choices{display:flex;align-items:center;gap:7px}.dssm-upload-link,.dssm-file-remove{padding:0;border:0;background:transparent;font:inherit;font-size:12px;cursor:pointer}.dssm-upload-link{color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-upload-link:hover{color:var(--dsw-alias-label-primary,#eeeeee);text-decoration:underline}.dssm-upload-link:disabled{opacity:.45;cursor:default}.dssm-upload-divider{color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:11px}.dssm-file{display:flex;align-items:center;gap:9px;padding:10px 11px;border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-primary,#eeeeee);font-size:12px}.dssm-file-kind{display:inline-flex;min-width:30px;height:24px;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));color:var(--dsw-alias-label-secondary,#b9b9b9);font-size:9px;font-weight:700}.dssm-file-name{min-width:0;overflow:hidden;flex:1;text-overflow:ellipsis;white-space:nowrap}.dssm-file-meta{color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:11px;white-space:nowrap}.dssm-file-remove{width:24px;height:24px;color:var(--dsw-alias-label-secondary,#b9b9b9);font-size:18px}.dssm-upload-requirements{padding:1px 1px 0}.dssm-upload-requirements ul{display:flex;margin:7px 0 0;padding-left:18px;flex-direction:column;gap:5px;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:11px;line-height:17px}.dssm-detail-section{gap:7px}.dssm-detail-path{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:14px;line-height:22px}.dssm-detail-section .dssm-note,.dssm-diag{font-size:14px;line-height:22px}.dssm-detail-path{padding:8px 10px;border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-secondary,#b9b9b9);word-break:break-all}.dssm-diag{padding:8px 10px;border-left:2px solid var(--dsw-alias-state-warn-primary,#d49245);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-trash-panel{display:flex;flex-direction:column;gap:10px}.dssm-trash-item{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;padding:11px 13px;border:0.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));border-radius:var(--dsw-radius-xl,20px);background:transparent}.dssm-trash-main{min-width:0;display:flex;flex-direction:column;gap:6px}.dssm-trash-item .dssm-name{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary,inherit)}.dssm-trash-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary,#909090);overflow-wrap:anywhere}.dssm-trash-source{min-width:0;background:transparent;color:var(--dsw-alias-label-tertiary,#a0a0a0)}.dssm-trash-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
@container(max-width:400px){.dssm-source-path{display:none}}@container(max-width:520px){.dssm-trash-item{grid-template-columns:minmax(0,1fr)}.dssm-skill-row{flex-wrap:wrap}.dssm-skill-actions{width:100%;margin-inline-start:0;justify-content:flex-end}.dssm-trash-actions{justify-content:flex-end}.dssm-actions{width:100%;margin-left:0}.dssm-actions button{flex:1}}.dssm-row-state{display:flex;align-items:center;justify-content:flex-end;gap:8px}
.dssm-icon-action{width:22px;min-width:22px;height:22px;padding:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary,#b9b9b9);border-color:var(--dsw-alias-border-l2,#494949)}.dssm-icon-action:not(:disabled):not(.dssm-icon-danger):hover{color:var(--dsw-alias-link,#4176e6)!important;border-color:var(--dsw-alias-link,#4176e6)!important}.dssm-icon-action.dssm-icon-danger{color:var(--dsw-alias-state-error-primary,#ef7272);border-color:var(--dsw-alias-state-error-primary,#ef7272)}.dssm-btn-danger:not(:disabled),.dssm-btn-danger.product-control-pending{color:var(--dsw-alias-state-error-primary,#ef7272)}
.dssm-read-loading{display:flex;align-items:center;min-height:40px;color:var(--dsw-alias-label-tertiary)}
.dssm-stat strong{font-variant-numeric:tabular-nums}
.dssm-market-source{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dssm-category-filters{display:flex;flex-wrap:wrap;gap:8px;margin-block:4px 20px}
.dssm-category-filters button[aria-pressed=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-weight:600}
@container(max-width:640px){
  .dssm-library-panel .dssm-filters{flex-wrap:wrap}
  .dssm-library-panel .dssm-filters .dssm-search{flex-basis:100%;min-width:0;order:1}
  .dssm-library-panel .dssm-filters .dssm-filter-actions{flex-basis:100%;min-width:0;flex-wrap:wrap;margin-left:0;order:2}
}
@container(max-width:520px){
  .dssm-scope-tabs{height:auto!important;min-height:40px!important;max-height:none!important}
  .dssm-scope-tabs [role=tab]{height:auto!important;min-height:36px;padding:4px!important;line-height:16px!important;overflow-wrap:anywhere}
  .dssm-scope-tabs [role=tab] svg{display:none}
}
.dssm-skill-category{display:block;margin-top:6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dssm-modal{max-height:100%}
.dssm-modal.dssm-modal-wide{width:min(760px,100%)}
.dssm-detail-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin:8px 0}
.dssm-detail-actions>span{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dssm-detail-actions>button{flex-shrink:0}
.dssm-detail-body{min-height:0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;line-height:1.6}
.dssm-detail-body[readonly]{resize:vertical}
.dssm-modal-content{flex:1;min-height:0;overflow:hidden}
.dssm-modal-content>div:last-child{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable}
.dssm-write-feedback{box-sizing:border-box;block-size:calc(3lh + 20px);flex:none;overflow-y:auto;overflow-wrap:anywhere;overscroll-behavior:contain;scrollbar-gutter:stable;font-size:12px;line-height:18px}
.dssm-directory-feedback{block-size:calc(2lh + 20px)}
.dssm-write-feedback:focus-visible{outline:var(--dsw-focus-ring-width,1px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-1px}

`;

    function translateOrFallback(t: Translate, key: string, fallback: string, params?: object) { var value = t(key, params); return typeof value === "string" && value !== key ? value : fallback; }
    function translateError(t: Translate, payload: unknown): string {
      if (remoteErrorOf(payload)?.code.startsWith('gateway/')) return t('error.remoteUnavailable');
      if (payload instanceof Error && !(payload as CodedError).code) return payload.message;
      if (payload && typeof payload === "object") {
        const item = payload as Diagnostic & {message?: unknown};
        if (typeof item.code === "string" && item.code) { var params = Object.assign({}, item.params || {}); if (params.action) params.action = translateOrFallback(t, "action." + params.action, String(params.action)); var translated = t(item.code, params); if (typeof translated === "string" && translated !== item.code) return translated; if (translated === item.code) return item.error !== undefined ? translateError(t, item.error) : item.code; }
        if (item.error !== undefined) return translateError(t, item.error); if (item.message !== undefined) return String(item.message);
      }
      return String(payload == null ? "" : payload);
    }
    function isSkillEnabled(skill: Partial<SkillView>): boolean { if (skill.enabled !== undefined) return skill.enabled === true; return !!(skill.invocationPolicyValid && skill.modelInvocable && skill.userInvocable && skill.managerEnabled !== false); }
    function countKey(key: string, count: number) { return key + (Number(count) === 1 ? ".one" : ".other"); }

    // getLocale().active 是宿主对 locale.preference 的最终有效解析，不读取网页/浏览器语言。
    function hostLocale() { return localeService?.getSnapshot().active; }
    function formatTrashTime(t: Translate, value: string) { return new Date(value).toLocaleString(hostLocale() || t("format.locale")); }
    function rootDisplayName(t: Translate, root: SkillRoot) { var base = translateOrFallback(t, "root." + (root.localeKey || root.kind || root.key), root.label); return root.projectName ? base + " · " + root.projectName : base; }
    function summarizeImportResult(t: Translate, data: ImportResult) {
      var importedItems = data && data.imported || [];
      var imported = importedItems.map(function (item) { return item.name; });
      var skipped = (data && data.skipped || []).map(function (item) { return item.name; });
      var warnings: string[] = [];
      importedItems.forEach(function (item) {
        (item.warnings || []).forEach(function (warning) { warnings.push(translateError(t, warning)); });
      });
      var summary;
      if (imported.length && skipped.length) summary = { ok: true, warning: true, imported: true, text: t("result.importPartial", { imported: imported.join(", "), skipped: skipped.join(", ") }) };
      else if (imported.length) summary = { ok: true, warning: false, imported: true, text: t("result.imported", { names: imported.join(", ") }) };
      else if (skipped.length) summary = { ok: false, warning: true, imported: false, text: t("result.importSkipped", { names: skipped.join(", ") }) };
      else summary = { ok: false, warning: false, imported: false, text: t("result.importEmpty") };
      if (warnings.length) {
        summary.warning = true;
        summary.text = t("result.importWarnings", { result: summary.text, warnings: warnings.join(t("format.warningSeparator")) });
      }
      const failures = (data.failed || []).map(item => {
        const name = item.source.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || item.source;
        return name + ": " + translateError(t, item);
      });
      if (failures.length) {
        summary.warning = summary.imported;
        summary.text = t("result.importFailures", { result: summary.text, failures: failures.join(t("format.warningSeparator")) });
      }
      return { ...summary, failed: failures.length > 0 };
    }
    function resultText(t: Translate, result: ResultMessage): string {
      switch (result.kind) {
        case 'message': return t(result.key, typeof result.params === 'function' ? result.params(t) : result.params);
        case 'failure': {
          const error = translateError(t, result.cause);
          return result.key ? t(result.key, { error }) : error;
        }
        case 'import': return summarizeImportResult(t, result.value).text;
        default: return assertNever(result);
      }
    }
    function normalizeSkillQuery(query: unknown) { return String(query == null ? "" : query).trim().toLowerCase(); }
    function matchSkillQuery(skill: SearchSkill, query: unknown) { var q = normalizeSkillQuery(query); if (!q) return true; return [skill.name, skill.declaredName, skill.description, skill.kind, skill.kindLabel, skill.statusLabel, skill.rootKey, skill.rootLabel].some(function (value) { return String(value == null ? "" : value).toLowerCase().includes(q); }); }
    function visibleSkillRoots<T extends {mutable?: boolean; exists?: boolean}>(roots: T[]) {
      return (roots || []).filter(function (root) {
        return root.mutable || root.exists !== false;
      });
    }
    function countSkillEnablement(list: {skill: Partial<SkillView>}[]) {
      var enabled = list.filter(function (row) { return isSkillEnabled(row.skill); }).length;
      return { total: list.length, enabled: enabled, disabled: list.length - enabled };
    }
    function canToggleSource(root: Partial<SkillRoot> | null | undefined) { return !!(root && root.toggleable !== false && root.kind !== "project-dsh"); }
    // 外部只读来源仅在有技能时展示；公司目录单独用于市场。
    function scopeSkillRoots(roots: RootView[]) {
      return visibleSkillRoots(roots).filter(function (root) {
        if (root.scope === "project") return false;
        return root.key === "company" || root.mutable || (root.skills || []).length > 0;
      });
    }
    var MAX_UPLOAD_ARCHIVE_BYTES = 32 << 20, MAX_UPLOAD_ENTRY_BYTES = 32 << 20, MAX_UPLOAD_TOTAL_BYTES = 64 << 20, MAX_UPLOAD_ENTRIES = 1000;
    function uploadFilePath(file: UploadFile) { return String(file && (file._dssmPath || file.webkitRelativePath || file.name) || "").replace(/\\/g, "/"); }
    function inspectUploadSelection(files: ArrayLike<UploadFile> | null): SelectionResult | null {
      var list = Array.from(files || []); if (!list.length) return null;
      if (list.length > MAX_UPLOAD_ENTRIES) return { error: { code: "error.upload.tooMany", params: { limit: MAX_UPLOAD_ENTRIES } } };
      var relative = list.some(function (file) { return uploadFilePath(file).includes("/"); });
      if (relative) {
        if (!list.some(function (file) { return /(^|\/)skill\.md$/i.test(uploadFilePath(file)); })) return { error: { code: "select.folder.invalid" } };
        var oversized = list.find(function (file) { return Number(file.size || 0) > MAX_UPLOAD_ENTRY_BYTES; });
        if (oversized) return { error: { code: "error.upload.tooLarge", params: { limit: MAX_UPLOAD_ENTRY_BYTES } } };
        var total = list.reduce(function (sum, file) { return sum + Number(file.size || 0); }, 0);
        if (total > MAX_UPLOAD_TOTAL_BYTES) return { error: { code: "error.upload.tooLarge", params: { limit: MAX_UPLOAD_TOTAL_BYTES } } };
        return { kind: "folder", name: uploadFilePath(list[0]).split("/")[0], files: list, count: list.length, size: total };
      }
      if (list.length !== 1) return { error: { code: "select.file.invalid" } };
      var name = String(list[0].name || ""), lower = name.toLowerCase();
      var size = Number(list[0].size || 0);
      if (lower === "skill.md") return size > MAX_UPLOAD_ENTRY_BYTES ? { error: { code: "error.upload.tooLarge", params: { limit: MAX_UPLOAD_ENTRY_BYTES } } } : { kind: "skill", name: name, files: list, count: 1, size: size };
      if (lower.endsWith(".zip")) return size > MAX_UPLOAD_ARCHIVE_BYTES ? { error: { code: "error.upload.archiveTooLarge", params: { limit: MAX_UPLOAD_ARCHIVE_BYTES } } } : { kind: "zip", name: name, files: list, count: 1, size: size };
      return { error: { code: "select.file.invalid" } };
    }
    async function buildUploadPayload(selection: UploadSelection, signal: AbortSignal) {
      const entries: { path: string; data: string }[] = [];
      for (const file of selection.files) {
        signal.throwIfAborted();
        const buffer = await file.arrayBuffer();
        signal.throwIfAborted();
        entries.push({ path: uploadFilePath(file), data: bytesToBase64(new Uint8Array(buffer)) });
      }
      return selection.kind === "zip" ? { name: selection.name, zip: entries[0].data } : { name: selection.name, entries };
    }
    async function droppedFiles(dataTransfer: DataTransfer, signal: AbortSignal) {
      signal.throwIfAborted();
      var items = Array.from(dataTransfer && dataTransfer.items || []), entries = items.map(function (item) { return item.webkitGetAsEntry && item.webkitGetAsEntry(); }).filter((entry): entry is FileSystemEntry => !!entry);
      if (!entries.length) return Array.from(dataTransfer && dataTransfer.files || []);
      const files: UploadFile[] = [];
      let directories = 0, total = 0;
      const failure = (code: string, params: Record<string, string | number>) => Object.assign(new Error(code), { code, params });
      // Bound directory enumeration before collecting files; no content is read until installation.
      const readEntry = async (entry: FileSystemEntry, prefix: string, depth: number): Promise<void> => {
        signal.throwIfAborted();
        const path = prefix + entry.name;
        if (depth > 64 || path.length > 512) throw failure("error.upload.path", { path });
        if (entry.isFile) {
          if (files.length >= MAX_UPLOAD_ENTRIES) throw failure("error.upload.tooMany", { limit: MAX_UPLOAD_ENTRIES });
          const file = await new Promise<UploadFile>((resolve, reject) => { (entry as FileSystemFileEntry).file(resolve, reject); });
          signal.throwIfAborted();
          if (file.size > MAX_UPLOAD_ENTRY_BYTES) throw failure("error.upload.tooLarge", { limit: MAX_UPLOAD_ENTRY_BYTES });
          if ((total += file.size) > MAX_UPLOAD_TOTAL_BYTES) throw failure("error.upload.tooLarge", { limit: MAX_UPLOAD_TOTAL_BYTES });
          file._dssmPath = prefix + file.name;
          files.push(file);
          return;
        }
        if (!entry.isDirectory) return;
        if (++directories > MAX_UPLOAD_ENTRIES) throw failure("error.upload.tooMany", { limit: MAX_UPLOAD_ENTRIES });
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        while (true) {
          const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => { reader.readEntries(resolve, reject); });
          signal.throwIfAborted();
          if (!batch.length) return;
          for (const child of batch) await readEntry(child, path + "/", depth + 1);
        }
      };
      for (const entry of entries) await readEntry(entry, "", 1);
      return files;
    }
    function hostButton(label: React.ReactNode, onClick: () => void, kind: "primary" | "outline" | "danger", state: { disabled?: boolean; pending?: boolean; busy?: boolean } = {}) {
      const className = [kind === "danger" ? "dssm-btn-danger" : "", state.pending && !state.disabled ? "product-control-pending" : ""].filter(Boolean).join(" ");
      return h(PrimitiveButton, { variant: kind === "primary" ? "primary" : "outline", className,
        disabled: state.disabled, "aria-disabled": state.disabled || state.pending || false, "aria-busy": state.busy,
        onClick: () => { if (!state.disabled && !state.pending) onClick(); } }, label);
    }
    function iconButton(label: string, icon: React.ReactNode, onClick: () => void, danger?: boolean, disabled?: boolean, pending?: boolean) {
      const props: React.ComponentProps<typeof PrimitiveButton> = {
        variant: "outline",
        size: "sm",
        className: "dssm-icon-action" + (danger ? " dssm-icon-danger" : "") + (pending && !disabled ? " product-control-pending" : ""),
        disabled,
        "aria-disabled": disabled || pending || false,
        "aria-busy": pending,
        "aria-label": label,
        title: label,
        icon,
        style: { width: 22, minWidth: 22, height: 22, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: "var(--dsw-radius-sm, 8px)" },
        onClick: () => { if (!disabled && !pending) onClick(); },
      };
      return h(PrimitiveButton, props);
    }



    var DSH_ICON_B64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAhKSURBVFhHrZd5bBTXHcdR/6iav5r2zx4q2NjG9q69u/b6Wts4xkaEcCotzQUhhZJSEM1BAkmEqrQEQRCKUm4IRCRgikOgCbRFSlSaQBraSEVKQ8CAMYcMe87xZmfmzZvZ+Va/t15jw+K2Un/SVzN7zPt93vsd8964cUMG4Bsj7r/Z39//7bNnz97//xCNRWMW8zXqC03TSjnnW4QQF4UQuuMIxh3BHC4Y3RfEHee2+GjZxaXbtnPR4nxLQtNKR0EUbmzb7nJdN4O8+UNXeeP7xeQjV1ButLwiyg2N6TgiYxh21ygIXdfLPM9L0B9E3vxickjOnXJ8PlJ8tOzREtKH6yaSyWTZcAgcx9lccO66LsaSIIliEnAKckaL/BZk23kIzp3N0vnJkye/JYQ4PwSQu9PhvXQ3wNgQBRCbOzkZCuF+Tb7HUZYKIbQhAP9OR/eScAXNArbN5eAFCHLOHacoyBCATznBHaFSdRQA9HsBCOGA87yT298J5HJyItJyXm4YwHU9KYLgYgikAMAdWDaXAFQZ5LsAwIoBOI4js71gnucNO9Z0Hac/O4MDBw/jUv+ArAyyS5cH8M7+Xnmfn7UDm3NYtg3PyxGcT1cq2TEBaJZk16/fwFt79mHlqjVYsvRXWL7iBax+5TeYOfdRVNY04YmFv0AqlZYzJTt85BjqW6bio48/kQ5JhUn0X7mGC32X5Qfb5vcGKDg/1Ps+mtu6MaGsBiXlIUysimBiZQQlFWFUh5pRWduMp5c9B8uyJTTZwUNHUFkbQyDSjnUb3kQ6reCDYyewb/8hzJn3FHp6j0oA07SKA9Cyk/Uc7EVJeQ0qg1HU1sVGqBWh+jZ5DUcnS5DHFizB5f4B+dzfznyBSNMUhBs7UdfchYfmPI7qcJsEauucha/OXZAAlm3fDUBNha7nL/Qh2tSOYLgRkWgrQnUxBCPNCISbEQy35BUhxRCKtmNSoAEPzpyHC32XJMQzK19BeaBRAtTUTUZj6zREmrqwfuPvKCQ+dUvOi4SAcy4B1q57HeNLKxGqb0F1TRTlVREEahuHQFoQCBEIKYYaWomGdlTVNmH6rDwEhWPp8udRHYphctcszP7xfGzZvgeMGTIJCYDeKcMADncYJYrneb5pmnhwxlws+vkvcfxPJ9Bz8D2sfe11zJr7UwkTCDXKUARCTaiJtCAcbcfkKQ+hIdYlV6KjayY+PH4CL770a5RURPDiy69C0zRZPfnyFDInRwFYNmeuJ8vLv3UrjmAoih0735LLSaVHDyiKgoOHDqN72mxMCtQhVB+ToaDrzl1v46+fnsaMOY+gIhCVIKEGyo8Y3nhzmxyH27zQKWVNjAIwLc6E68HL5fyr166jJtyA1S+vke9C27ZlPyAQsqtXr+PJp55GRXWdXIlItB2PzV+E0599jr6+S2hspbi3oq7xAYQbOvD+0Q/zAJwXyjv/VhQjAAzTZpzaqOP6yVQaLa0PYPqMudB1hpznSXISDUKmKCqeeHIxKqoiiDS0oaomivUb35C/vbp2A0oqQqhv7kRH90z0XcwnJj0/EoDybhiAGRazuYusafumxbFg4WKUTKzERx//RT5MnazQoAoQ/VcG0DFlunROeUGhWLhoKbqmzZaJSmW64tlVcuVGdteiABozmWkLqHpW/rh9x2587wcTsPBnS6hnyxDQi4R6fT6Z8k3n6B+OYVJ1BLWRFlTXNqC0olb2jfqmDjS0dOKTT0/L/9HzYwKoepZlrTyAZQtcGbiGjs5uTCitwNZtu+Qg5lC36++/goGr1+R3ZKtWr0FpeVCWbDDcJENCML9dt1G24MLSjwmQUQ3GTAeKnvUVLQvXA/Yf+D3KyqsQCIaxZ+8+WUJk7x0+imhTG955t0euhqKqeHje4xhfWoVIfQyVwXosXf7s8IvsvwJIKozpBkdGzfqKbhIIKCTrN2xCaVklyiqqsfKFl/Dlv77Gmb9/Icv0RyWTsGzFc0gmU0in01i8ZBkqqyOoCtZh3qMLsL/nEOLxhIQcCXEXwMmzZ++PpxlTmI2UwvyMlgVJ1U0YJsfW7btRF23C9384HsHaCOoamlETjiIUacTEigA6u6dL0LWvbcCSpSvwk0fmo61jKmLt3Tj+xz//5xyQACmmZzQLyQzz04qBtJoXhcNyPJz+/B9Y8czzaI61oyoQQvmkACoqg6gNR1EXbUb3tJnY+/a79IaDpumgZkahGem4CEB+Q0IAt5K6llRNxFO6n8wwJDMGCiAphcG0XbAsx5dfXcDhIx9g5+692LFrDw709MoGpKpyQ5WvFJc6py91p/ORAK7r5rdktDGMZ4zzac3CzaSWu5XSkUgTRF4pxZBXgjFMAccFPB+0z5dX4fmwbAdG1qLtltwjkmgnJEZs40YAyJ7vukObUrJ4hm22BDAYV8XNpEYgiKfZbRCFViK/GqS0wpBRGRTVgMpMMMOCkbWRtWxYFm2/aLNKvYN6iIAr94rDAHK3Q0eB4XPBucs3ylKqmVANB4MJVQwmtdzNhObfTGp+PKn78bTuJ9KMwuOnFMNPq4afUQ0qWZ96h6abvm6YPjMs38haPnXUrGX7lsV92+byUMIdJ+fQkuRnn6DDkHReOB5dvDI4NZ7SM7YLZHTbTyhZkJJSJtKqCUpURbeg6jY0wwaVrp7lMLIODMsBNTMqX4u7oNbOhQdHeBBuDrlc/mgmhMhomjZ1pO/hm3+eO1d2bTC9dTCuXByMq2y0NHYzSdJZPK2zRFpn1D/SCmPUyBSNlGWanmXU2nWSYTKWtZghZV7Sjey2G5dvyJnf84RMtmnTpvt6T5z47vFTp74zlk79D9rU23tfMV//Btfumph3iobTAAAAAElFTkSuQmCC";
    var WB_ICON_B64 = "data:image/png;base64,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";
    var CCSWITCH_ICON_B64 = "data:image/png;base64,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";
    var QODER_P0 = "M23.376 14.458v-4.056c0-2.304-1.003-4.154-2.748-5.075L11.612.574l-.046.086-.045.086c1.68.886 2.644 2.673 2.644 4.902v4.056a7.928 7.928 0 01-.014.454l-.005.061c-.005.081-.01.164-.018.245a4.897 4.897 0 01-.011.1l-.01.076c-.008.068-.015.135-.025.203l-.018.113-.01.058a9.99 9.99 0 01-.098.513l-.007.03a7.209 7.209 0 01-.074.294l-.024.086c-.027.099-.056.197-.087.296l-.027.085a9.592 9.592 0 01-.111.323l-.033.085-.018.046c-.032.082-.064.166-.098.248-.019.048-.04.096-.061.145l-.007.017a6 6 0 01-.084.187c-.024.056-.05.11-.077.165-.03.061-.058.122-.089.182a9.423 9.423 0 01-.176.332c-.03.056-.062.111-.094.167-.031.053-.062.108-.095.16-.033.055-.066.11-.101.164-.033.053-.065.104-.1.155-.034.055-.07.107-.111.169l-.099.144a15.193 15.193 0 01-.34.457c-.04.05-.08.102-.121.151l-.107.128-.007.008a6.987 6.987 0 01-.262.298l-.149.16-.116.12a9.562 9.562 0 01-.204.198l-.03.03-.072.069a9.05 9.05 0 01-.263.235l-.025.022-.029.026-.042.035a11.7 11.7 0 01-.22.18l-.07.055-.018.013a8.904 8.904 0 01-.194.146c-.029.02-.057.042-.086.063a7.7 7.7 0 01-.22.152l-.057.04a8.865 8.865 0 01-.293.185l-.062.037a10.424 10.424 0 01-.307.173l-.037.02-.196.103-.108.052-.012.006a6.196 6.196 0 01-.315.143c-.065.028-.13.054-.196.08l-.035.014-.086.034c-.07.026-.143.05-.215.075l-.039.014-.064.023a8.056 8.056 0 01-.323.097l-.63.173a7.285 7.285 0 01-.33.08l-.07.015c-.053.012-.104.023-.157.032l-.065.011-.085.015a2.332 2.332 0 01-.194.027l-.085.01a4.715 4.715 0 01-.16.018l-.034.003a4.861 4.861 0 01-.246.016h-.033a2.714 2.714 0 01-.155.005h-.106a3.384 3.384 0 01-.225-.007H4.86l-.15-.012-.066-.006a5.586 5.586 0 01-.187-.02l-.04-.005a5.14 5.14 0 01-.219-.035l-.054-.01a6.943 6.943 0 01-.347-.082l-.03-.008-.038-.01a5.034 5.034 0 01-.269-.086l-.063-.023a4.216 4.216 0 01-.188-.073l-.071-.031-.016-.007a4.959 4.959 0 01-.16-.074l-.026-.013a.164.164 0 00-.014-.007l-.671-.351.486.486h.016l8.995 4.742.093.048.03.014.02.01c.056.026.111.052.169.076l.016.008.073.032.195.076.022.008a.718.718 0 01.03.012l.014.004a4.693 4.693 0 00.323.1l.027.007c.073.02.147.038.22.055l.018.004.027.006.066.013.088.016c.075.014.15.026.226.038l.042.004c.064.009.128.016.193.022l.126.012.06.003.05.002.098.005c.046.002.094.002.14.003h.12c.05 0 .1-.002.161-.005h.033l.07-.004a6.17 6.17 0 00.184-.014l.033-.003a.753.753 0 00.058-.005l.108-.012.081-.01.08-.01.129-.021.082-.014.071-.012c.054-.01.107-.021.16-.033l.066-.013.059-.013c.096-.022.192-.046.287-.073l.63-.172a7.354 7.354 0 00.397-.122l.04-.015c.075-.025.149-.051.222-.078.032-.011.062-.024.093-.037l.03-.012c.067-.027.135-.054.2-.082l.128-.056.195-.09.021-.01.102-.05c.068-.034.135-.069.202-.105l.037-.02.073-.038c.08-.044.16-.092.24-.139l.026-.015a8.086 8.086 0 00.322-.2l.065-.045 1.98.902a1.748 1.748 0 002.472-1.59v-7.33l.004.004z";
    var QODER_P1 = "M11.617.576a3.904 3.904 0 00-.093-.047c-.016-.009-.033-.016-.05-.024a5.854 5.854 0 00-.166-.077l-.09-.04a4.094 4.094 0 00-.194-.074c-.017-.006-.035-.015-.053-.02l-.013-.005a5.18 5.18 0 00-.277-.088l-.07-.019a4.034 4.034 0 00-.219-.053c-.015-.003-.03-.008-.044-.012L10.253.1l-.057-.011a5.177 5.177 0 00-.225-.036L9.928.047a5.972 5.972 0 00-.191-.022L9.669.02a1.33 1.33 0 00-.058-.005L9.515.009a4.058 4.058 0 00-.111-.005C9.354 0 9.304 0 9.254 0h-.109c-.052 0-.106.004-.16.004L8.884.01A5.32 5.32 0 008.7.022l-.083.006h-.008c-.05.005-.1.013-.15.019l-.12.014c-.056.008-.112.018-.169.028-.037.006-.074.011-.11.018a7.054 7.054 0 00-.572.133l-.63.172c-.111.031-.22.064-.33.1-.037.011-.072.025-.108.037a12.91 12.91 0 00-.345.126c-.067.027-.133.054-.2.083l-.128.055a11.916 11.916 0 00-.318.15 7.376 7.376 0 00-.311.163c-.082.045-.16.092-.24.14a9.424 9.424 0 00-.35.218l-.016.01-.06.04a9.242 9.242 0 00-.51.37 12.54 12.54 0 00-.315.254l-.043.034-.01.007-.045.041c-.09.078-.18.158-.268.24l-.106.101c-.07.067-.139.135-.207.204l-.056.054-.063.067-.153.164-.12.133-.148.17c-.024.03-.049.057-.073.086l-.043.053a5.96 5.96 0 00-.123.155l-.118.151c-.04.053-.08.106-.118.16l-.075.101-.038.056-.107.155-.11.164a9.91 9.91 0 00-.168.265c-.012.02-.023.043-.037.063a12.43 12.43 0 00-.192.335l-.09.168c-.019.034-.04.07-.057.105-.011.022-.02.043-.032.065l-.092.188-.08.167a19.15 19.15 0 00-.083.192c-.017.038-.035.076-.05.115-.008.016-.014.034-.021.051-.035.083-.067.167-.1.253l-.051.134c-.04.11-.077.22-.113.33l-.02.057c0 .002 0 .005-.002.007l-.008.026c-.032.1-.06.2-.09.301l-.023.089c-.027.1-.052.2-.075.301l-.007.03a7.63 7.63 0 00-.057.267l-.008.048c-.015.074-.026.148-.038.223L.082 8.4c-.011.078-.02.156-.029.234-.006.051-.013.103-.017.154a6.57 6.57 0 00-.02.26c-.003.044-.007.086-.009.13-.004.128-.007.257-.007.386v4.056c0 1.478.42 2.741 1.138 3.692A4.75 4.75 0 002.73 18.67l9.015 4.753c-1.656-.874-2.728-2.685-2.73-5.051v-4.056c0-.13.004-.26.01-.39.002-.043.006-.085.01-.128.005-.088.01-.174.019-.261l.017-.155c.01-.077.018-.155.029-.234l.026-.164c.013-.074.025-.15.039-.223.02-.105.04-.21.064-.313l.008-.031c.023-.1.048-.201.075-.301l.023-.088c.028-.1.058-.202.09-.302l.008-.025.021-.063c.036-.11.073-.22.113-.33l.052-.134c.031-.085.065-.169.1-.253.022-.056.047-.111.07-.166a13.856 13.856 0 01.164-.358c.03-.063.06-.126.092-.188l.088-.172a9.22 9.22 0 01.187-.338l.096-.164c.034-.057.069-.112.104-.168l.1-.159a10.49 10.49 0 01.567-.786l.123-.155.116-.139c.05-.057.098-.115.148-.171a14.092 14.092 0 01.272-.297 9.706 9.706 0 01.432-.425c.088-.083.177-.163.268-.241l.054-.048a10.08 10.08 0 01.553-.435l.092-.068c.075-.053.15-.105.226-.156.019-.013.038-.028.06-.04a9.18 9.18 0 01.362-.227c.08-.047.16-.094.241-.139l.11-.058a7.643 7.643 0 01.521-.256l.126-.056a7.509 7.509 0 01.546-.208l.107-.037c.11-.036.22-.069.33-.1l.63-.172c.095-.026.191-.05.287-.072l.097-.02c.062-.014.125-.029.187-.04l.114-.018c.055-.01.11-.02.166-.028.04-.006.08-.01.12-.014.053-.007.105-.014.157-.019l.083-.006c.061-.005.123-.01.184-.013.034-.003.067-.003.101-.004l.16-.006h.11a3.187 3.187 0 01.261.008l.153.01.067.007c.064.006.128.013.192.022l.043.005a5.232 5.232 0 01.281.047l.141.03c.073.016.146.035.218.053l.07.019c.094.026.187.055.278.087l.067.025a4.326 4.326 0 01.449.19l.143.072L11.617.576z";
    var CODEX_D = "M6.13671 5.82399V4.30398C6.13671 4.17596 6.18431 4.07991 6.29527 4.01598L9.32406 2.256C9.73637 2.01602 10.228 1.90406 10.7353 1.90406C12.6382 1.90406 13.8434 3.3921 13.8434 4.97604C13.8434 5.088 13.8434 5.21602 13.8274 5.34404L10.6877 3.488C10.4975 3.37605 10.3071 3.37605 10.1168 3.488L6.13671 5.82399ZM13.209 11.7441V8.11195C13.209 7.88789 13.1138 7.72791 12.9236 7.61594L8.94344 5.27995L10.2437 4.5279C10.3547 4.46397 10.4499 4.46397 10.5609 4.5279L13.5896 6.28789C14.4619 6.79996 15.0484 7.88789 15.0484 8.94385C15.0484 10.1598 14.335 11.28 13.209 11.7441ZM5.20114 8.54404L3.90086 7.77608C3.78989 7.71215 3.7423 7.6161 3.7423 7.48808V3.96811C3.7423 2.25615 5.04259 0.960061 6.80278 0.960061C7.46883 0.960061 8.08714 1.18413 8.61056 1.58409L5.48672 3.40816C5.29649 3.52012 5.20129 3.68011 5.20129 3.90418L5.20114 8.54404ZM7.99999 10.176L6.13671 9.12005V6.8801L7.99999 5.82414L9.8631 6.8801V9.12005L7.99999 10.176ZM9.19719 15.0401C8.53113 15.0401 7.91282 14.816 7.3894 14.4161L10.5132 12.5919C10.7034 12.48 10.7987 12.3201 10.7987 12.096V7.45596L12.1149 8.22392C12.2258 8.28785 12.2734 8.3839 12.2734 8.51192V12.0319C12.2734 13.7438 10.9572 15.0401 9.19719 15.0401ZM5.43898 11.4721L2.41018 9.71211C1.53796 9.20003 0.95134 8.11211 0.95134 7.05615C0.95134 5.82414 1.68077 4.72016 2.80657 4.25611V7.9041C2.80657 8.12817 2.90177 8.28815 3.092 8.40012L7.05637 10.72L5.75609 11.4721C5.64513 11.5361 5.54993 11.5361 5.43898 11.4721ZM5.26465 14.0961C3.47278 14.0961 2.15658 12.736 2.15658 11.056C2.15658 10.928 2.17249 10.8 2.18826 10.672L5.3121 12.4961C5.50234 12.608 5.69273 12.608 5.88297 12.4961L9.8631 10.1762V11.6962C9.8631 11.8242 9.8155 11.9202 9.70454 11.9841L6.67574 13.7441C6.26344 13.9841 5.77199 14.0961 5.26465 14.0961ZM9.19719 16C11.1159 16 12.7174 14.624 13.0823 12.8C14.8582 12.3359 16 10.6559 16 8.944C16 7.82396 15.5243 6.73603 14.668 5.95201C14.7473 5.61598 14.7949 5.27995 14.7949 4.94407C14.7949 2.65612 12.9554 0.944002 10.8305 0.944002C10.4025 0.944002 9.99013 1.00794 9.57782 1.15201C8.86416 0.447988 7.88099 0 6.80278 0C4.88403 0 3.28254 1.37593 2.91768 3.19999C1.14173 3.66404 0 5.34404 0 7.056C0 8.17604 0.475669 9.26397 1.33197 10.048C1.25269 10.384 1.20509 10.72 1.20509 11.0559C1.20509 13.3438 3.04456 15.0559 5.16946 15.0559C5.59753 15.0559 6.00984 14.9921 6.42215 14.848C7.13565 15.552 8.11882 16 9.19719 16Z";
    var CURSOR_D = "M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z";
    var WINDSURF_D = "M23.78 5.004h-.228a2.187 2.187 0 00-2.18 2.196v4.912c0 .98-.804 1.775-1.76 1.775a1.818 1.818 0 01-1.472-.773L13.168 5.95a2.197 2.197 0 00-1.81-.95c-1.134 0-2.154.972-2.154 2.173v4.94c0 .98-.797 1.775-1.76 1.775-.57 0-1.136-.289-1.472-.773L.408 5.098C.282 4.918 0 5.007 0 5.228v4.284c0 .216.066.426.188.604l5.475 7.889c.324.466.8.812 1.351.938 1.377.316 2.645-.754 2.645-2.117V11.89c0-.98.787-1.775 1.76-1.775h.002c.586 0 1.135.288 1.472.773l4.972 7.163a2.15 2.15 0 001.81.95c1.158 0 2.151-.973 2.151-2.173v-4.939c0-.98.787-1.775 1.76-1.775h.194c.122 0 .22-.1.22-.222V5.225a.221.221 0 00-.22-.222z";
    var TRAE_D = "M24 20.541H3.428v-3.426H0V3.4h24V20.54zM3.428 17.115h17.144V6.827H3.428v10.288zm8.573-5.196l-2.425 2.424-2.424-2.424 2.424-2.424 2.425 2.424zm6.857-.001l-2.424 2.423-2.425-2.423 2.425-2.425 2.424 2.425z";
    var ROO_D = "M20.113 5.5l-.442 1.557a.157.157 0 01-.196.106l-7.414-2.157a.16.16 0 00-.143.028l-7.342 5.74a.159.159 0 01-.074.032l-4.37.656a.154.154 0 00-.132.162l.02.245c.005.078.071.14.152.141l5.074.128.058.002 3.75-1.953a.16.16 0 01.164.01l2.657 1.847a.152.152 0 01.066.125l-.023 2.45c0 .032.01.063.028.089l3.737 5.227c.03.04.077.065.129.065h1.182a.153.153 0 00.14-.224l-2.664-4.919a.15.15 0 01.005-.152l1.389-2.169a.156.156 0 01.062-.055l4.965-2.456a.16.16 0 01.158.01l1.418.921a.16.16 0 00.087.026h1.289c.125 0 .2-.136.13-.237l-3.578-5.29c-.074-.109-.246-.082-.282.044z";
    var CB_P0 = "M18.777 1.647c.28-.02.536.114.972.51 1.018.926 2.437 2.828 3.318 4.452l.34.631.482.24.11.06v3.638a5.206 5.206 0 00-5.32-1.23c-.491.166-1.021.471-2.08 1.082l-6.09 3.516c-1.057.61-1.586.916-1.975 1.259a5.208 5.208 0 00-1.493 5.572c.165.49.471 1.02 1.082 2.08l.315.543h-3.26c-.685 0-1.34-.135-1.939-.377-.169-.956-.009-1.789.469-2.335.158-.18.164-.189.13-.493a11.846 11.846 0 01-.057-1.711l.02-.444-.667-1.18C2.1 15.622 1.445 14.078 1.192 12.9c-.133-.647-.125-.934.04-1.146.1-.128.427-.261.822-.334.994-.175 3.162-.017 5.575.41l.25.043.551-.487c.915-.81 1.522-1.264 2.641-1.962 1.167-.73 2.484-1.331 3.967-1.807l.476-.152.261-.688c.937-2.471 1.896-4.293 2.58-4.9.235-.21.25-.22.422-.23z";
    var CB_P1 = "M12.139 18.2a1.203 1.203 0 011.642.44l1.296 2.243a1.204 1.204 0 01-2.083 1.203l-1.296-2.243a1.203 1.203 0 01.44-1.644zM18.629 14.452a1.203 1.203 0 011.642.44l1.295 2.244a1.203 1.203 0 11-2.083 1.203l-1.295-2.243a1.203 1.203 0 01.44-1.644z";
    var OC_P0 = "M16.877 1.912c.58-.27 1.14-.323 1.616-.037a.317.317 0 01-.326.542c-.227-.136-.547-.153-1.022.068-.352.165-.765.45-1.234.866 2.683 1.17 4.4 3.5 5.148 5.921a6.421 6.421 0 00-.704.184c-.578.016-1.174.204-1.502.735-.338.55-.268 1.276.072 2.069l.005.012.007.014c.523 1.045 1.318 1.91 2.2 2.284-.912 3.274-3.44 6.144-5.972 6.988v2.109h-2.11v-2.11c-1.043.417-2.086.01-2.11 0v2.11h-2.11v-2.11c-2.531-.843-5.061-3.713-5.973-6.987.882-.373 1.678-1.238 2.2-2.284l.007-.014.006-.012c.34-.793.41-1.518.071-2.069-.327-.531-.923-.719-1.503-.735a6.409 6.409 0 00-.704-.183c.749-2.421 2.466-4.751 5.149-5.922-.47-.416-.88-.701-1.234-.866-.474-.221-.794-.204-1.021-.068a.318.318 0 01-.435-.109.317.317 0 01.109-.433c.476-.286 1.036-.233 1.615.037.49.229 1.031.628 1.621 1.182A9.924 9.924 0 0112 2.568c1.199 0 2.284.19 3.256.526.59-.554 1.13-.953 1.62-1.182zM8.835 6.577a1.266 1.266 0 100 2.532 1.266 1.266 0 000-2.532zm6.33 0a1.267 1.267 0 100 2.533 1.267 1.267 0 000-2.533z";
    var OC_P1 = "M.395 13.118c-.966-1.932-.163-3.863 2.41-3.365v-.001l.05.01c.084.018.17.038.26.06.033.009.067.017.1.027.084.022.168.048.255.076l.09.027c.528 0 .95.158 1.16.501.212.343.212.87-.105 1.61-.085.17-.178.333-.276.489l-.01.017a4.967 4.967 0 01-.62.791l-.019.02c-1.092 1.117-2.496 1.336-3.295-.262z";
    var OC_P2 = "M21.193 9.753c2.574-.5 3.378 1.433 2.411 3.365-.58 1.159-1.476 1.361-2.342.96l-.011-.005a2.419 2.419 0 01-.114-.056l-.019-.01a2.751 2.751 0 01-.115-.067l-.023-.014c-.035-.022-.071-.044-.106-.068l-.05-.035c-.55-.388-1.062-1.007-1.44-1.76-.276-.647-.311-1.132-.174-1.472.176-.439.636-.639 1.23-.639.032-.011.066-.02.099-.03.08-.026.16-.05.238-.072l.117-.03a5.502 5.502 0 01.3-.067z";

    function getRootBrandIcon(key: string) {
      var k = String(key || "").toLowerCase();
      if (k.includes("dsh")) {
        return h("img", { src: DSH_ICON_B64, width: 16, height: 16, alt: "DSH", style: { width: 16, height: 16, objectFit: "contain", borderRadius: 3, display: "block" } });
      }
      if (k.includes("workbuddy")) {
        return h("img", { src: WB_ICON_B64, width: 16, height: 16, alt: "WorkBuddy", style: { width: 16, height: 16, objectFit: "contain", borderRadius: 3, display: "block" } });
      }
      if (k.includes("ccswitch") || k.includes("cc-switch")) {
        return h("img", { src: CCSWITCH_ICON_B64, width: 16, height: 16, alt: "CC Switch", style: { width: 16, height: 16, objectFit: "contain", borderRadius: 3, display: "block" } });
      }
      if (k.includes("qoder") || k.includes("lingma")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "#2ADB5C", d: QODER_P0 }),
          h("path", { fill: "#ffffff", d: QODER_P1 })
        );
      }
      if (k.includes("codex")) {
        return h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "currentColor", d: CODEX_D })
        );
      }
      if (k.includes("cursor")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "currentColor", fillRule: "evenodd", d: CURSOR_D })
        );
      }
      if (k.includes("claude")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "#D97757", fillRule: "evenodd", clipRule: "evenodd", d: "M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z" })
        );
      }
      if (k.includes("gemini")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "#3b82f6", d: "M12 2C12 7.5 7.5 12 2 12c5.5 0 10 4.5 10 10 0-5.5 4.5-10 10-10-5.5 0-10-4.5-10-10z" })
        );
      }
      if (k.includes("opencode")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "currentColor", d: "M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0l4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z" })
        );
      }
      if (k.includes("copilot")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "currentColor", d: "M12 2a8 8 0 0 0-8 8v4a4 4 0 0 0 4 4h1v2a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-2h1a4 4 0 0 0 4-4v-4a8 8 0 0 0-8-8zm-3 8a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm6 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z" })
        );
      }
      if (k.includes("windsurf")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "#00d084", fillRule: "evenodd", clipRule: "evenodd", d: WINDSURF_D })
        );
      }
      if (k.includes("trae")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "#32F08C", d: TRAE_D })
        );
      }
      if (k.includes("openclaw")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "#FF4D4D", fillRule: "evenodd", d: OC_P0 }),
          h("path", { fill: "#FF4D4D", d: OC_P1 }),
          h("path", { fill: "#FF4D4D", d: OC_P2 })
        );
      }
      if (k.includes("roo")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("path", { fill: "#eab308", fillRule: "evenodd", d: ROO_D })
        );
      }
      if (k.includes("codebuddy")) {
        return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
          h("rect", { width: 24, height: 24, rx: 5, fill: "#2EA99D" }),
          h("path", { fill: "#ffffff", d: CB_P0 }),
          h("path", { fill: "#ffffff", d: CB_P1 })
        );
      }
      // 公共 Agent 及默认: 翡翠绿 AI Agent 头盔
      return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, style: { display: "block" } },
        h("path", { fill: "#10b981", d: "M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h2a5 5 0 0 1 5 5v1a3 3 0 0 1 1 2.23V17a3 3 0 0 1-3 3h-1.1A6 6 0 0 1 12 22a6 6 0 0 1-4.9-2H6a3 3 0 0 1-3-3v-1.77A3 3 0 0 1 4 13v-1a5 5 0 0 1 5-5h2V5.73A2 2 0 0 1 10 4a2 2 0 0 1 2-2zm-3 10a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm-6 5a4 4 0 0 0 6 0H9z" })
      );
    }

    // 键盘、焦点与弹层生命周期由原生 Modal 管理。
    function Modal(props: ModalProps) {
      return h(PrimitiveModal, {
              open: true,
              title: props.title,
              description: props.description,
              footer: props.footer,
              onClose: props.onClose,
              closeLabel: props.closeLabel,
              className: ["dssm-modal", props.className].filter(Boolean).join(" "),
              contentClassName: ["dssm-modal-content", props.contentClassName].filter(Boolean).join(" "),
            }, props.children ? h("div", null, props.children) : undefined);
    }

    function SkillManagerSection(props: SectionProps) {
      const sessionId = props.useSessions(snapshot => Object.values(snapshot.byId)
        .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id);
      var scopes = react.useState("market"), filtersState = react.useState<Record<string, Filters>>({}), expandedState = react.useState<Record<string, boolean>>({});
      // 按会话重挂载请求和表单状态，旧会话的异步响应不能覆盖新会话页面。
      return h(SkillManagerView, Object.assign({}, props, { key: sessionId || "no-session", sessionId: sessionId, scope: scopes[0], setScope: scopes[1], savedFilters: filtersState[0], setSavedFilters: filtersState[1], expanded: expandedState[0], setExpanded: expandedState[1] }));
    }
    function readLoading(label: string, directory = false) {
      return h("div", { key: "loading", role: "status", "aria-label": label, className: directory ? "product-capability-pending" : "dssm-read-loading" }, h(StateDot, { state: "ongoing", size: 14, className: "product-read-indicator" }));
    }

    function SkillManagerView(props: ViewProps) {
      var t = props.t;
      const sessionApi = react.useMemo(() => props.apiForSession(props.sessionId), [props.apiForSession, props.sessionId]);
      const callApi = props.api;
      const useRepositoryUI = react.useMemo(() => createRepositoryUI({ react, Modal, SourceSelect, destination: destinationKit, api: callApi, translateError, getLocale: hostLocale }), [callApi]);
      var ss = react.useState<{loading: boolean; error: unknown; data: ManagerSnapshot | null}>({ loading: true, error: null, data: null }), snapshot = ss[0], setSnapshot = ss[1];
      var bs = react.useState<{ method: SkillMethod; target?: WriteTarget } | null>(null);
      const write = bs[0], setWrite = bs[1], busy = write !== null;
      function togglePending(method: 'setSkillEnabled' | 'setSourceEnabled', root: string, name?: string, workspace?: string) {
        const target = write?.target;
        return write?.method === method && target !== undefined && 'root' in target && target.root === root
          && ('name' in target ? target.name : undefined) === name && target.workspace === workspace;
      }
      var scope = props.scope;
      function setScope(value: React.SetStateAction<string>) {
        if (!setModal(null)) return;
        props.setScope(value);
      }
      var expanded = props.expanded, setExpanded = props.setExpanded, savedFilters = props.savedFilters, setSavedFilters = props.setSavedFilters;
      var ms = react.useState<ModalState>(null), modal = ms[0];
      function setModal(value: ModalState) {
        if (formWriting()) return false;
        if (modal !== null && value === null) captureActionFocus();
        if (value !== "import") cancelRead("upload");
        if (value !== "detail") {
          cancelRead("detail");
          setDetail(null);
        }
        ms[1](value);
        return true;
      }
      var rs = react.useState<ResultMessage | null>(null), result = rs[0] && rs[0].scope === scope ? rs[0] : null;
      // 异步操作保留发起时的页签，完成提示不能泄漏到后来切换的页面。
      function setResult(value: ResultMessage | null) { rs[1](value ? Object.assign({}, value, { scope: scope }) : null); }
      var ids = react.useState<DestinationValue>(defaultDestination()), importDestination = ids[0], setImportDestination = ids[1];
      var wss = react.useState<SkillOutput<"listWorkspaces">["items"]>([]), workspaceRows = wss[0], setWorkspaceRows = wss[1];
      var wps = react.useState(""), selectedWorkspace = wps[0], setSelectedWorkspace = wps[1];
      var selectedWorkspaceRef = react.useRef("");
      var wls = react.useState<{ loading: boolean; loaded: boolean; error: unknown }>({ loading: false, loaded: false, error: null }), workspaceList = wls[0], setWorkspaceList = wls[1];
      var wds = react.useState<Record<string, { loading: boolean; loaded: boolean; error: unknown; roots: RootView[] }>>({}), workspaceDetails = wds[0], setWorkspaceDetails = wds[1];
      var us = react.useState<UploadSelection | null>(null), upload = us[0], setUpload = us[1];
      var ds = react.useState<DetailRead | null>(null), detailRead = ds[0], setDetail = ds[1];
      var detail = detailRead?.value;
      const detailArea = react.useRef<HTMLDivElement>(null);
      const detailRetry = useRetryFocus(() => detailArea.current?.querySelector<HTMLTextAreaElement>('textarea') ?? detailArea.current);
      const directorySearch = react.useRef<HTMLInputElement>(null);
      const searchSelections = react.useRef(new Map<string, {
        value: string; start: number; end: number; direction: HTMLInputElement['selectionDirection'];
      }>());
      const directoryArea = react.useRef<HTMLDivElement>(null);
      const directoryRetry = useRetryFocus(() => directorySearch.current ?? directoryArea.current);
      const actionFocus = react.useRef<{ element: HTMLElement; scope: string }>();
      const focusScope = react.useRef(scope);
      focusScope.current = scope;
      react.useLayoutEffect(() => {
        const previous = actionFocus.current;
        if (busy || !previous) return;
        actionFocus.current = undefined;
        const { element } = previous;
        if (previous.scope !== scope || element.ownerDocument.activeElement !== element.ownerDocument.body) return;
        const target = element !== element.ownerDocument.body && element.isConnected && !element.matches(':disabled') && !element.closest('[hidden]')
          ? element : directorySearch.current ?? directoryArea.current;
        if (target) focusWithoutRing(target, { preventScroll: true });
      });
      function captureActionFocus() {
        const element = directoryArea.current?.ownerDocument.activeElement;
        if (element instanceof HTMLElement) actionFocus.current = { element, scope };
      }
      var inflightRef = react.useRef(false);
      function captureReadFocus() {
        if (inflightRef.current) return;
        const area = directoryArea.current;
        const element = area?.ownerDocument.activeElement;
        if (element instanceof HTMLElement && area?.contains(element)) actionFocus.current = { element, scope: focusScope.current };
      }
      function formWriting() { return inflightRef.current && modal !== null && modal !== "detail"; }
      var importInputRef = react.useRef<HTMLInputElement>(null);
      var folderInputRef = react.useRef<HTMLInputElement>(null);
      const importChoiceRef = react.useRef<HTMLButtonElement>(null);
      const folderChoiceRef = react.useRef<HTMLButtonElement>(null);
      var pickerOpenRef = react.useRef(false);
      react.useEffect(function () {
        if (modal !== "import") return;
        const inputs = [importInputRef.current, folderInputRef.current];
        function release() { pickerOpenRef.current = false; }
        for (const input of inputs) input?.addEventListener("cancel", release);
        return function () {
          for (const input of inputs) input?.removeEventListener("cancel", release);
          release();
        };
      }, [modal]);
      const readRequests = react.useRef(new Map<string, AbortController>());
      const lifetime = react.useRef(new AbortController());
      function cancelRead(key: string) {
        readRequests.current.get(key)?.abort();
        readRequests.current.delete(key);
      }
      function beginRead(key: string) {
        cancelRead(key);
        const request = new AbortController();
        if (lifetime.current.signal.aborted) request.abort();
        else readRequests.current.set(key, request);
        return request;
      }
      function finishRead(key: string, request: AbortController) {
        if (readRequests.current.get(key) === request) readRequests.current.delete(key);
      }
      react.useEffect(() => {
        lifetime.current = new AbortController();
        return () => {
          lifetime.current.abort();
          for (const request of readRequests.current.values()) request.abort();
          readRequests.current.clear();
        };
      }, []);
      function refresh(silent: boolean, checkCompany = false) {
        const request = beginRead("catalog");
        if (request.signal.aborted) return Promise.resolve();
        setSnapshot(previous => !silent || previous.error ? { ...previous, loading: true } : previous);
        return sessionApi("readState", { scope: {}, refreshCompany: checkCompany }, request.signal).then(function (data) {
          if (request.signal.aborted) return;
          captureReadFocus();
          setSnapshot({ loading: false, error: null, data: data });
          return data;
        }).catch(function (error) {
          if (request.signal.aborted) return;
          captureReadFocus();
          setSnapshot(previous => ({ ...previous, loading: false, error }));
        }).finally(() => { finishRead("catalog", request); });
      }
      react.useEffect(function () {
        void refresh(false).then(value => { if (value !== undefined) return refresh(true, true); });
        return () => { cancelRead("catalog"); };
      }, []);
      async function post<K extends SkillMethod>(path: K, body: SkillInput<K> | ((signal: AbortSignal) => Promise<SkillInput<K>>), success?: string | ((data: SkillOutput<K>) => ResultMessage), successParams?: ResultParams): Promise<SkillOutput<K>> {
        const signal = lifetime.current.signal;
        signal.throwIfAborted();
        if (inflightRef.current) throw { error: "operation already in progress" };
        captureActionFocus();
        inflightRef.current = true;
        setWrite({ method: path, ...(typeof body !== "function" && "target" in body ? { target: body.target } : {}) });
        rs[1](previous => previous && previous.scope === scope && (!previous.ok || previous.warning) ? previous : null);
        try {
          const input = typeof body === "function" ? await body(signal) : body;
          signal.throwIfAborted();
          const data = await sessionApi(path, input, signal);
          if (!signal.aborted) setResult(typeof success === 'function' ? success(data) : success ? { ok: true, kind: 'message', key: success, params: successParams || data || {} } : null);
          var operationScope = "target" in input ? input.target : "request" in input ? input.request : "scope" in input ? input.scope : undefined;
          var scopedWorkspace = operationScope && "workspace" in operationScope && typeof operationScope.workspace === "string" ? operationScope.workspace : "";
          await Promise.all([refresh(true), scopedWorkspace ? loadWorkspaceDetail(scopedWorkspace) : null]);
          return data;
        } catch (error) {
          if (!signal.aborted) setResult({ ok: false, kind: 'failure', key: "error.action", cause: error });
          throw error;
        } finally {
          inflightRef.current = false;
          if (!signal.aborted) setWrite(null);
        }
      }
      function openDetail(root: RootView, skill: SkillView, workspacePath?: string) {
        readDetail({ root: root.key, name: skill.name, ...workspacePath ? { workspace: workspacePath } : {} });
      }
      function readDetail(target: DetailRead['target']) {
        if (formWriting() || readRequests.current.has("detail")) return;
        const request = beginRead("detail");
        if (request.signal.aborted) return;
        setDetail(previous => previous?.target === target ? { ...previous, loading: true } : { target, loading: true });
        setModal("detail");
        void sessionApi("readDetail", { target }, request.signal)
          .then(value => { if (!request.signal.aborted) setDetail({ target, loading: false, value }); })
          .catch(error => {
            if (request.signal.aborted) return;
            setDetail({ target, loading: false, error });
          }).finally(() => {
            finishRead("detail", request);
          });
      }
      function dismissForm() { if (inflightRef.current) return; if (modal === "import") { pickerOpenRef.current = false; setUpload(null); } setResult(null); setModal(null); }
      function selectUploadFiles(files: ArrayLike<UploadFile> | null) { if (inflightRef.current || lifetime.current.signal.aborted) return; cancelRead("upload"); pickerOpenRef.current = false; var selected = inspectUploadSelection(files); if (!selected) return; if (selected.error) { setUpload(null); setResult({ ok: false, kind: 'failure', cause: selected.error }); return; } setUpload(selected); setResult(null); }
      async function selectDroppedFiles(dataTransfer: DataTransfer) {
        if (inflightRef.current) return;
        const request = beginRead("upload");
        try {
          const files = await droppedFiles(dataTransfer, request.signal);
          if (request.signal.aborted) return;
          finishRead("upload", request);
          selectUploadFiles(files);
        } catch (error) {
          if (!request.signal.aborted && !inflightRef.current) setResult({ ok: false, kind: 'failure', cause: error });
        } finally {
          finishRead("upload", request);
        }
      }
      function clearUploadFiles(event: React.MouseEvent<HTMLButtonElement>) {
        if (inflightRef.current) return;
        cancelRead("upload");
        const target = upload?.kind === "folder" ? folderChoiceRef.current : importChoiceRef.current;
        if (target && event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
          focusWithoutRing(target, { preventScroll: true });
        }
        setUpload(null);
      }
      function openNativePicker(ref: React.RefObject<HTMLInputElement | null>) { if (inflightRef.current || pickerOpenRef.current || !ref.current) return; pickerOpenRef.current = true; ref.current.value = ""; try { ref.current.click(); } catch (error) { pickerOpenRef.current = false; setResult({ ok: false, kind: 'failure', key: "error.upload.picker", cause: error }); } }
      function submitImport() { const selection = upload; if (!selection || !destinationReady(importDestination, workspaceRows, userDestinations)) return; cancelRead("upload"); post("uploadSkill", async function (signal) { return { request: Object.assign({}, await buildUploadPayload(selection, signal), destinationPayload(importDestination)) }; }, function (data) { var summary = summarizeImportResult(t, data); return { ok: summary.ok, warning: summary.warning, kind: 'import', value: data }; }).then(function (data) { var summary = summarizeImportResult(t, data); if (summary.imported && !summary.failed) { setModal(null); setUpload(null); } }).catch(function (_error) { /* post displays the structured failure. */ }); }
      var data = snapshot.data || { roots: [], writeDestinations: [], projects: [], trash: [], warnings: [] }, allRoots = snapshot.error ? [] : data.roots || [];
      var filterKey = scope === "market" ? "market" : scope === "project" ? "project" : "user", filters = savedFilters[filterKey] || { query: "", source: "", status: "" }, query = filters.query, source = filters.source;
      function rememberSearchSelection() {
        const input = directorySearch.current;
        if (input && input.selectionStart !== null && input.selectionEnd !== null) searchSelections.current.set(filterKey, {
          value: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection,
        });
      }
      function restoreSearchSelection() {
        const input = directorySearch.current, selection = searchSelections.current.get(filterKey);
        if (input && input.selectionStart === input.selectionEnd && selection?.value === input.value) input.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
      }
      function updateFilter(key: string, value: string) { setSavedFilters(function (previous) { return Object.assign({}, previous, { [filterKey]: Object.assign({}, filters, { [key]: value }) }); }); }
      function setQuery(value: string) { updateFilter("query", value); }
      function setSource(value: string) { if (setModal(null)) updateFilter("source", value); }
      var selectedDetail = workspaceDetails[selectedWorkspace];
      var roots = scope === "trash" ? [] : scope === "project" ? visibleSkillRoots(selectedDetail?.roots || []) : scopeSkillRoots(allRoots).filter(function (root) { return scope === "market" ? root.key === "company" : root.key !== "company"; });
      var filteredOptionsRoots = roots.filter(function (r) { return r.key === "company" || (r.skills || []).length > 0; });
      var activeSource = scope === "user" && filteredOptionsRoots.some(function (root) { return root.key === source; }) ? source : "";
      function categoryLabel(name: string) { var preset = CONTENT_CATEGORIES.find(category => category.zh === name); return preset ? preset[hostLocale() === 'zh' ? 'zh' : 'en'] : name; }
      var categoryFilters = [{ value: '', label: t('category.all') }, ...CONTENT_CATEGORIES.map(category => ({ value: 'name:' + category.zh, label: categoryLabel(category.zh) }))];
      var activeCategory = categoryFilters.some(item => item.value === filters.category) ? filters.category || '' : '';
      function skillCategoryName(root: RootView, skill: SkillView) {
        return resolveContentCategory(root.categories.find(category => category.id === skill.categoryId)?.name).zh;
      }
      function workspacePath(row: SkillOutput<"listWorkspaces">["items"][number]) { return row.registeredPaths[0] || ""; }
      function selectWorkspace(path: string) {
        if (!workspaceRows.some(function (row) { return row.available && workspacePath(row) === path; })) return;
        if (!setModal(null)) return;
        selectedWorkspaceRef.current = path;
        setSelectedWorkspace(path);
        if (!workspaceDetails[path]) loadWorkspaceDetail(path);
      }
      function loadWorkspaces(readSelected = scope === "project", forceDetail = false) {
        const request = beginRead("workspaces");
        if (request.signal.aborted) return Promise.resolve([]);
        setWorkspaceList(previous => ({ ...previous, loading: true }));
        return callApi("listWorkspaces", {}, request.signal).then(function (listed) {
          if (request.signal.aborted) return [];
          var items = listed.items || [];
          captureReadFocus();
          setWorkspaceRows(items);
          setWorkspaceList({ loading: false, loaded: true, error: null });
          var selected = items.find(function (row) { return row.available && workspacePath(row) === selectedWorkspaceRef.current; }) || items.find(function (row) { return row.available && workspacePath(row); });
          var path = selected ? workspacePath(selected) : "";
          selectedWorkspaceRef.current = path;
          setSelectedWorkspace(path);
          if (readSelected && path && (forceDetail || !workspaceDetails[path])) loadWorkspaceDetail(path);
          return items;
        }).catch(function (error) {
          if (request.signal.aborted) return [];
          captureReadFocus();
          setWorkspaceList(previous => ({ ...previous, loading: false, error }));
          return [];
        }).finally(() => { finishRead("workspaces", request); });
      }
      // 只读所选登记路径：详情按路径缓存，操作完成后只重新读取原工作区。
      function loadWorkspaceDetail(path: string) {
        const key = "workspace:" + path;
        const request = beginRead(key);
        if (request.signal.aborted) return Promise.resolve();
        setWorkspaceDetails(previous => ({ ...previous, [path]: { loading: true, loaded: previous[path]?.loaded ?? false, error: previous[path]?.error ?? null, roots: previous[path]?.roots ?? [] } }));
        return callApi("readWorkspace", { workspace: path }, request.signal).then(value => {
          if (request.signal.aborted) return;
          captureReadFocus();
          setWorkspaceDetails(previous => ({ ...previous, [path]: { loading: false, loaded: true, error: null, roots: value.roots } }));
        }).catch(error => {
          if (request.signal.aborted) return;
          captureReadFocus();
          setWorkspaceDetails(previous => ({ ...previous, [path]: { loading: false,
            loaded: previous[path]?.loaded ?? false, error, roots: previous[path]?.roots ?? [] } }));
        }).finally(() => { finishRead(key, request); });
      }
      function refreshWorkspaceDetails() {
        for (const key of readRequests.current.keys()) {
          if (key === "workspaces" || key.startsWith("workspace:")) cancelRead(key);
        }
        setWorkspaceDetails(previous => {
          var path = selectedWorkspaceRef.current, current = previous[path];
          return current ? { [path]: { ...current, loading: false } } : {};
        });
        return loadWorkspaces(true, true);
      }
      function refreshPage() {
        if (readRequests.current.has("catalog")) return;
        void refresh(false, true);
        if (scope === "project") void refreshWorkspaceDetails();
      }
      function retryDirectory() {
        if (readRequests.current.has("catalog")) return;
        refreshPage();
      }
      function openCreate() { if (!formWriting()) props.startCreation(); }
      function openImport() { if (inflightRef.current) return; setResult(null); setUpload(null); setImportDestination(defaultDestination()); setModal("import"); loadWorkspaces(); }
      function openConfirmation(value: ConfirmModal) { if (inflightRef.current) return; setResult(null); setModal(value); }
      var userDestinations = (data.writeDestinations || []).filter(function (item) { return item.key === "dsh" || item.key === "agents"; });
      // 项目条目用原项目的登记路径恢复：不依赖当前会话。找不到登记路径时不编造，交给服务端按会话判断。
      function trashRestoreBody(item: TrashItem) {
        var projectRoot = item.root && item.root.scope === "project" ? item.root.projectRoot : "";
        var row = projectRoot ? workspaceRows.find(function (candidate) { return candidate.projectRoot === projectRoot && candidate.available; }) : undefined;
        return row ? { id: item.id, workspace: row.registeredPaths[0] || row.path } : { id: item.id };
      }
      function trashRootLabel(item: TrashItem) { return item.root && item.root.scope === "project" ? t("root.projectDsh") + " · " + (item.root.projectName || item.root.projectRoot) : translateOrFallback(t, "root." + (item.root?.localeKey || item.root?.key || "dsh"), item.root?.label || t("root.dsh")); }
      function renderRootIcon(key: string) {
        return h("span", { className: "dssm-brand-icon", "aria-hidden": true, style: { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 16, height: 16, flexShrink: 0 } }, getRootBrandIcon(key));
      }
      var sourceOptions = filteredOptionsRoots.map(function (root) {
        return { value: root.key, label: t("filter.option", { name: rootDisplayName(t, root), count: root.skills.length }) };
      });
      var options = [{ value: "", label: t("filter.all") as React.ReactNode }, ...sourceOptions];

      function renderLinkedNote(skill: SkillView) {
        if (skill.linked !== true) return null;
        return h("div", { className: "dssm-note" }, t("skill.linked"));
      }
      function renderFallback(skill: SkillView) {
        if (!skill.fallbackTo) return null;
        var target = allRoots.find(function (root) { return root.key === skill.fallbackTo!.root; });
        if (!target) return null;
        return h("div", { className: "dssm-note dssm-fallback" }, t("status.fallback." + skill.fallbackTo.scope, { source: rootDisplayName(t, target) }));
      }
      function renderSkillStatusIcon(key: string, title?: string, cls?: string) {
        var isSuccess = key === "status.enabled";
        var isWarn = key === "status.disabled";
        var isError = key === "status.invalid";
        var color = isSuccess ? "var(--dsw-alias-state-success-primary, #51b976)" :
                    isWarn ? "var(--dsw-alias-state-warn-primary, #d49245)" :
                    isError ? "var(--dsw-alias-state-error-primary, #ef7272)" :
                    "var(--dsw-alias-label-tertiary, #a0a0a0)";
        var iconD = isSuccess ? "M8 0a8 8 0 100 16A8 8 0 008 0zm3.28 6.72l-4 4a.75.75 0 01-1.06 0l-2-2a.75.75 0 111.06-1.06L7 9.44l3.47-3.47a.75.75 0 011.06 1.06z" :
                    isWarn ? "M8 0a8 8 0 100 16A8 8 0 008 0zm3 8.75H5a.75.75 0 010-1.5h6a.75.75 0 010 1.5z" :
                    isError ? "M8.982 1.566a1.13 1.13 0 00-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767L8.982 1.566zM8 5c.535 0 .954.462.9.995l-.35 3.507a.552.552 0 01-1.1 0L7.1 5.995A.905.905 0 018 5zm.002 6a1 1 0 110 2 1 1 0 010-2z" :
                    "M8.28 1.34a.75.75 0 00-.56 0l-6.5 2.5a.75.75 0 000 1.41l6.5 2.5a.75.75 0 00.56 0l6.5-2.5a.75.75 0 000-1.41l-6.5-2.5zm5.97 6.41L8 10.15 1.75 7.75l-.5.19a.75.75 0 000 1.41l6.5 2.5a.75.75 0 00.56 0l6.5-2.5a.75.75 0 000-1.41l-.56-.2zM14.25 11.5L8 13.9 1.75 11.5l-.5.19a.75.75 0 000 1.41l6.5 2.5a.75.75 0 00.56 0l6.5-2.5a.75.75 0 000-1.41l-.56-.19z";
        var tooltip = title || t(key);
        return h("span", {
          className: "dssm-status " + (cls || ""),
          title: tooltip,
          "aria-label": tooltip,
          style: { display: "inline-flex", alignItems: "center", justifyContent: "center", color: color, width: 20, height: 20, verticalAlign: "middle" }
        },
          h("svg", { viewBox: "0 0 16 16", width: 14, height: 14, fill: "currentColor", "aria-hidden": true },
            h("path", { d: iconD })
          )
        );
      }
      function renderSkill(root: RootView, skill: SkillView, workspacePath?: string) {
        var scoped = function <T extends object>(extra: T) { return workspacePath ? Object.assign({}, extra, { workspace: workspacePath }) : extra; };
        var enabled = isSkillEnabled(skill);
        var showSwitch = root.toggleable !== false;
        var toggleLocked = root.enabled === false || (skill.loadable === false && !(enabled && skill.managerOverride === true));
        var statusKey = skill.shadowedBy ? "status.shadowed" : skill.loadable === false ? "status.invalid" : enabled ? "status.enabled" : "status.disabled";
        var cls = skill.shadowedBy ? "dssm-shadowed" : enabled ? "dssm-enabled" : "dssm-disabled";
        var showStatus = !showSwitch || !!skill.shadowedBy || skill.loadable === false;
        var menu: { value: string; label: string; danger?: boolean }[] = [{ value: "detail", label: t("btn.detail") }];
        if (root.key !== "company" && "dshDesktop" in globalThis && skill.loadable) menu.push({ value: "submit-company", label: t("btn.submitCompany") });
        if (root.key !== 'company') CONTENT_CATEGORIES.forEach(function (category) {
          menu.push({ value: 'preset-category:' + category.id, label: t('category.assign', { name: categoryLabel(category.zh) }) });
        });
        if (skill.installSource && skill.linked !== true) menu.push({ value: "update", label: t("repo.manageUpdate") });
        if (root.mutable && skill.linked !== true) menu.push({ value: "trash", label: t("btn.trash"), danger: true });
        var statusTitle = skill.shadowedBy ? t("status.shadowedBy", { source: (function () { var winner = allRoots.find(function (item) { return item.key === skill.shadowedBy!.root; }); return winner ? rootDisplayName(t, winner) : skill.shadowedBy!.root; })() }) : undefined;
        var skillActions: React.ReactNode[] = [
          h(SourceSelect, { action: true, icon: h(IconEllipsisOutlineRegular, { size: 16 }), label: t("btn.more"), options: menu.map(item => ({ ...item, disabled: busy && item.value !== "detail" })), onChange: function (action) {
          if (action === "detail") openDetail(root, skill, workspacePath);
          if (action === "submit-company") document.dispatchEvent(new CustomEvent("dsh:company-content-submit", { cancelable: true,
            detail: { name: skill.declaredName || skill.name, prepare: (signal: AbortSignal) => sessionApi("exportSkill", { target: scoped({ root: root.key, name: skill.name }) }, signal) } }));
          if (action.startsWith('preset-category:')) {
            var presetCategory = CONTENT_CATEGORIES.find(category => category.id === action.slice('preset-category:'.length));
            if (presetCategory) post('assignCategory', { target: scoped({ root: root.key, name: skill.name, categoryId: presetCategory.id }) }, 'category.assigned', () => ({ name: skill.name, category: categoryLabel(presetCategory.zh) })).catch(function (_error) { /* post displays the localized failure. */ });
          }
          if (action === "update") { repositoryUI.focusSource(skill.installSource!, skill.name); setScope("repositories"); }
          if (action === "trash") openConfirmation({ type: "trash-confirm", root: root.key, name: skill.name, workspace: workspacePath });
        } }),
        ];
        skillActions.push(h("div", { className: "dssm-row-state", "aria-disabled": busy || toggleLocked,
          "aria-busy": togglePending('setSkillEnabled', root.key, skill.name, workspacePath) }, showStatus ? renderSkillStatusIcon(statusKey, statusTitle, cls) : null, showSwitch ? h(Switch, { checked: enabled, label: t("skill.toggle") + " " + skill.name, disabled: toggleLocked, onChange: function (enabled) { if (inflightRef.current || toggleLocked) return; post("setSkillEnabled", { target: scoped({ root: root.key, name: skill.name }), enabled }).catch(function (_error) { /* post displays the localized failure. */ }); } }) : null));
        var skillName = skill.declaredName || skill.name;
        var description = skill.description || t("note.missing");
        return h("div", { key: root.key + ":" + skill.name, className: "dssm-skill-row" },
        h("div", { className: "dssm-skill-copy" }, h("div", { className: "dssm-name" }, skillName), h("div", { className: "dssm-skill-desc", title: skill.description || undefined }, description),
          h('span', { className: 'dssm-skill-category' }, categoryLabel(skillCategoryName(root, skill))),
          skill.shadowedBy ? h("div", { className: "dssm-note" }, statusTitle) : null,
          skill.loadable === false ? h("div", { className: "dssm-note" }, t("skill.unavailable")) : null,
          renderLinkedNote(skill), renderFallback(skill)), h("div", { className: "dssm-skill-actions" }, ...skillActions));
      }
      var rows = roots.flatMap(function (root) { return (root.skills || []).map(function (skill) { return { root: root, skill: skill }; }); });
      var filteredRows = rows.filter(function (row) { return (!activeSource || row.root.key === activeSource) && (!activeCategory || 'name:' + skillCategoryName(row.root, row.skill) === activeCategory) && (!filters.status || isSkillEnabled(row.skill) === (filters.status === "enabled")) && matchSkillQuery(Object.assign({}, row.skill, { rootLabel: rootDisplayName(t, row.root) }), query); });
      var summary = countSkillEnablement(rows);
      function sourceExtra(root: RootView, workspacePath: string | undefined, displayName: string) {
        var scoped = workspacePath ? { root: root.key, workspace: workspacePath } : { root: root.key };
        var actions: React.ReactNode[] = [];
        if (canToggleSource(root)) actions.push(h(Switch, { checked: root.enabled, label: t("source.toggle") + " " + displayName, onChange: function (enabled) { if (inflightRef.current) return; post("setSourceEnabled", { target: scoped, enabled }).catch(function (_error) { /* post displays the localized failure. */ }); } }));
        return h("span", { className: "dssm-source-actions", "aria-disabled": busy,
          "aria-busy": togglePending('setSourceEnabled', root.key, undefined, workspacePath), onClick: function (event: React.MouseEvent) { event.stopPropagation(); } }, ...actions);
      }
      function renderRoot(root: RootView, workspacePath?: string, keyPrefix?: string) {
        var filtered = filteredRows.filter(function (row) { return row.root.key === root.key; });
        if (activeSource && root.key !== activeSource || (query || filters.status || activeCategory) && !filtered.length) return null;
        var expansionKey = JSON.stringify([filterKey, keyPrefix || "", root.key, query, activeSource, filters.status, activeCategory]);
        // 选中工作区的来源默认展开，直接显示技能；全局来源默认行为保持不变。
        var open = expanded[expansionKey] === undefined ? (workspacePath ? true : !!(query || activeSource || filters.status || activeCategory)) : expanded[expansionKey];
        var displayName = workspacePath ? rootDisplayName(t, Object.assign({}, root, { projectName: undefined })) : rootDisplayName(t, root);
        return h("section", { key: (keyPrefix || "") + root.key, className: "dssm-source", "data-source-key": root.key },
          h("div", { className: "dssm-source-head" },
            h("button", { type: "button", className: "dssm-source-toggle", "aria-expanded": open, onClick: function () { setExpanded(function (previous) { var next: Record<string, boolean> = {}; next[expansionKey] = !open; return Object.assign({}, previous, next); }); } }, h(IconChevronDownOutlineRegular, { size: 12, className: "dssm-fold-chevron" + (open ? " is-open" : "") }), h("div", { className: "dssm-source-label" }, renderRootIcon(root.key), h("span", { className: "dssm-source-title" }, displayName), h("span", { className: "dssm-count" }, t(countKey("summary.group", filtered.length), { count: filtered.length })), h("span", { className: "dssm-source-path", title: root.path }, root.path))),
            sourceExtra(root, workspacePath, displayName)),
          open ? h("div", { className: "dssm-source-body", role: "region" }, filtered.length
            ? h("div", { className: "dssm-skill-list" }, filtered.map(function (row) { return renderSkill(root, row.skill, workspacePath); }))
            : h("div", { className: "dssm-empty" }, t("empty.source"))) : null);
      }
      function renderList() {
        if (scope === "market") return h("div", { key: "market-skills", className: filteredRows.length ? "dssm-skill-list" : "product-capability-empty" }, filteredRows.length
          ? filteredRows.map(function (row) { return renderSkill(row.root, row.skill); })
          : t(query || filters.status || activeCategory ? "empty.search" : "empty.company"));
        var project = scope === "project", path = project ? selectedWorkspace : undefined;
        var groups = roots.map(function (root) { return renderRoot(root, path, path ? path + "|" : undefined); }).filter(Boolean);
        var body: React.ReactNode = groups.length ? groups : h("div", { className: "product-capability-empty" }, t(query || filters.status || activeCategory ? "empty.search" : "empty.source"));
        var projectError = project && (workspaceList.error || selectedDetail?.error)
          ? h("div", { key: "workspace-error", className: "dssm-feedback dssm-error", role: "alert" },
            t(workspaceList.error ? "workspace.listFailed" : "workspace.loadFailed", { error: translateError(t, workspaceList.error || selectedDetail?.error) })) : null;
        if (project) {
          if (projectError && !selectedDetail?.loaded) body = null;
          else if (workspaceList.loading && !workspaceList.loaded || selectedWorkspace && (!selectedDetail || selectedDetail.loading && !selectedDetail.loaded)) body = readLoading(t("workspace.loading"), true);
          else if (!selectedWorkspace) body = h("div", { className: "product-capability-empty" }, t(workspaceRows.length ? "workspace.unavailable" : "project.empty"));
          else if (!rows.length && !query && !filters.status) body = h("div", { className: "product-capability-empty" }, t("workspace.noSkills"));
        }
        return h("div", { key: "sources", id: "dssm-scope-panel", "aria-busy": workspaceList.loading || selectedDetail?.loading || false, role: "tabpanel", "aria-labelledby": "dssm-tab-" + scope, className: "dssm-sources" }, body, projectError);
      }
      function renderTrash() {
        return h("div", { key: "trash", id: "dssm-scope-panel", role: "tabpanel", "aria-labelledby": "dssm-tab-trash", className: "dssm-trash-panel" },
          data.trash.length ? data.trash.map(function (item) {
            return h("div", { key: item.id, className: "dssm-trash-item", role: "group", "aria-label": item.name },
              h("div", { className: "dssm-trash-main" },
                h("div", { className: "dssm-name" }, item.name),
                h("div", { className: "dssm-trash-meta" },
                  h("time", { dateTime: item.deletedAt }, t("trash.deletedAt", { time: formatTrashTime(t, item.deletedAt) })),
                  h("span", { className: "dssm-trash-source" }, t("trash.source", { source: trashRootLabel(item) })))),
              h("div", { className: "dssm-trash-actions" },
                iconButton(t("btn.restore"), h(IconUnarchiveOutlineRegular, { size: 16 }), function () { post("restoreTrash", { id: (trashRestoreBody(item)).id, scope: trashRestoreBody(item) }, "result.restored", { name: item.name }).catch(function () {}); }, false, false, busy),
                iconButton(t("btn.delete.forever"), h(IconTrashOutlineRegular, { size: 16 }), function () { openConfirmation({ type: "delete-confirm", id: item.id, name: item.name }); }, true, false, busy)));
          }) : h("div", { className: "product-capability-empty" }, t("trash.empty")));
      }
      var repositoryUI = useRepositoryUI({ active: scope === "repositories", t: t, getSignal: () => lifetime.current.signal, onInstalled: function () { return Promise.all([refresh(false), refreshWorkspaceDetails()]); } });
      function getTabIcon(value: string) {
        const Icon = value === "user" ? IconGlobeOutlineRegular : value === "project" ? IconFolderCloseRegular : value === "repositories" ? IconBrowseOutlineRegular : IconTrashOutlineRegular;
        return h(Icon, { key: "icon", size: 14 });
      }
      function scopeTab(value: string): SegmentedTab<string> {
        var text = t("scope." + value);
        var count = value === "trash" && !snapshot.error ? (data.trash || []).length : 0;
        var icon = getTabIcon(value);
        return {
          value: value,
          id: "dssm-tab-" + value,
          panelId: "dssm-scope-panel",
          label: count > 0 ? [icon, text, h("span", { key: "count", className: "dssm-trash-count" }, count)] : [icon, text]
        };
      }
      var tabItems: readonly [SegmentedTab<string>, ...SegmentedTab<string>[]] = [scopeTab("user"), scopeTab("project"), scopeTab("repositories"), scopeTab("trash")];
      var tabs = scope === "market" ? null : h(SegmentedTabs, { key: "tabs", className: "dssm-scope-tabs", label: t("scope.label"), value: scope, onChange: function (next: string) { setScope(next); if (next === "project" || next === "trash") loadWorkspaces(next === "project"); if (next === "trash") refresh(true); }, items: tabItems });
      var skillControls = [ scope === "project" ? null : h("div", { key: "summary", className: "dssm-summary", "aria-busy": snapshot.loading }, ([["total", "summary.total"], ["enabled", "summary.enabled"], ["disabled", "summary.disabled"]] as const).map(function (item) { return h("div", { key: item[1], className: "dssm-stat" }, h("strong", null, snapshot.data && !snapshot.error ? summary[item[0]] : "—"), t(countKey(item[1], summary[item[0]]), { count: summary[item[0]] }).replace(String(summary[item[0]]), "")); })), h("div", { key: "filters", className: "dssm-filters" }, scope === "project" || scope === "market" ? null : h("div", { className: "dssm-source-filter" }, h(SourceSelect, { value: activeSource, label: t("filter.source"), options: options, onChange: setSource })), h("div", { className: "dssm-status-filter" }, h(SourceSelect, { value: filters.status, label: t("filter.status"), options: [{ value: "", label: t("filter.statusAll") }].concat(["enabled", "disabled"].map(function (value) { return { value: value, label: t("status." + value) }; })), onChange: function (value) { updateFilter("status", value); } })), scope === "project" ? h("div", { className: "dssm-project-filter" }, h(SourceSelect, { value: selectedWorkspace, label: t("filter.workspace"), disabled: !workspaceRows.length, pending: workspaceList.loading, options: workspaceRows.map(function (row) { return { value: workspacePath(row), label: row.name + (!row.available ? " · " + t("workspace.unavailable") : "") + (workspaceRows.filter(function (other) { return other.name === row.name; }).length > 1 ? " · " + workspacePath(row) : ""), disabled: !row.available || !workspacePath(row) }; }), onChange: selectWorkspace })) : null, h(Input, { ref: directorySearch, className: "dssm-search", value: query, onBlur: rememberSearchSelection, onFocus: restoreSearchSelection, "aria-label": t("search"), placeholder: t("search.placeholder"), onChange: function (e) { setQuery(e.target.value); } }),
        scope !== "trash" ? h("div", { className: "dssm-filter-actions" },
          scope === "market" ? roots.filter(canToggleSource).map(function (root) { return h("div", { key: root.key, className: "dssm-market-source", "aria-disabled": busy, "aria-busy": togglePending('setSourceEnabled', root.key) }, h("span", null, t("market.source")), h(Switch, { checked: root.enabled, label: t("market.source"), onChange: function (enabled) { if (inflightRef.current) return; post("setSourceEnabled", { target: { root: root.key }, enabled }).catch(function (_error) { /* post displays the localized failure. */ }); } })); }) : null,
          iconButton(t("btn.refresh"), h(IconRefreshOutlineRegular, { size: 16 }), refreshPage, false, false, snapshot.loading),
          scope === "market" ? null : h(PrimitiveButton, { variant: "outline", size: "sm", icon: h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": true, focusable: "false" }, h("path", { d: "M2.5 10.5v2a1 1 0 001 1h9a1 1 0 001-1v-2M8 2.5v7M5 5.5l3-3 3 3", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })), onClick: openImport, "aria-disabled": busy, className: busy ? "product-control-pending" : undefined }, t("import.global")),
          h(PrimitiveButton, { variant: "primary", size: "sm", icon: h(IconPlusOutlineRegular, { size: 16 }), onClick: openCreate }, t("btn.create"))
        ) : null), h('div', { key: 'categories', className: 'dssm-category-filters', role: 'group', 'aria-label': t('category.filter') }, categoryFilters.map(item => h(PrimitiveButton, { key: item.value, size: 'sm', variant: 'ghost', 'aria-pressed': activeCategory === item.value, onClick: () => updateFilter('category', item.value) }, item.label)))];
      var directoryError = snapshot.error ? h("div", { key: "error", className: "dssm-feedback dssm-error", role: "alert" },
        h("p", null, t("error.catalogRead", { error: translateError(t, snapshot.error) })),
        h(PrimitiveButton, { ref: directoryRetry, variant: "outline", "aria-disabled": snapshot.loading, "aria-busy": snapshot.loading,
          className: snapshot.loading ? "product-control-pending" : undefined, onClick: retryDirectory }, t("btn.retry"))) : null;
      var directoryContent = !snapshot.data ? (snapshot.error ? null : readLoading(t("loading"), true))
        : scope === "repositories" ? repositoryUI.content : scope === "project" ? renderList()
          : snapshot.error ? null : scope === "trash" ? renderTrash() : renderList();
      var bodyContent: React.ReactNode[] = ([h("style", { key: "css" }, CSS), h("header", { key: "head", className: "product-capability-header" }, h("div", { className: "product-capability-heading" }, h("h1", { className: "product-capability-title" }, t("title")), h("p", { className: "product-capability-description" }, t("desc"))))] as React.ReactNode[]).concat(scope === "trash" || scope === "repositories" ? [] : skillControls, [writeFeedback(true)], (data.warnings || []).map(function (warning, index) { return h("div", { key: "warning-" + index, className: "dssm-feedback dssm-warning", role: "alert" }, translateError(t, warning)); }), [directoryError, directoryContent]);
      var market = scope === "market";
      var primaryTabs = h(SegmentedTabs, { key: "catalog-tabs", className: "dssm-catalog-tabs", label: t("scope.catalog"), value: market ? "market" : "mine", onChange: function (next: string) { setScope(next === "market" ? "market" : "user"); }, items: [
        { value: "market", id: "dssm-library-tab-market", panelId: "dssm-library-panel", label: t("scope.market") },
        { value: "mine", id: "dssm-library-tab-mine", panelId: "dssm-library-panel", label: t("scope.mine") }
      ] });
      var content: React.ReactNode[] = [bodyContent[0], bodyContent[1], primaryTabs, h("div", { key: "catalog-panel", id: "dssm-library-panel", ref: directoryArea, tabIndex: -1, role: "tabpanel", "aria-labelledby": "dssm-library-tab-" + (market ? "market" : "mine"), "aria-busy": snapshot.loading, className: "dssm-library-panel" }, tabs, ...bodyContent.slice(2))];

      function writeFeedback(directory = false) {
        const feedback = directory && modal !== null && modal !== "detail" ? null : result;
        return h("div", { key: directory ? "result" : undefined, className: "dssm-write-feedback" + (directory ? " dssm-directory-feedback" : ""), tabIndex: feedback ? 0 : undefined },
          feedback ? h("div", { className: "dssm-feedback" + (feedback.warning ? " dssm-warning" : feedback.ok ? "" : " dssm-error"), role: !directory || !feedback.ok || feedback.warning ? "alert" : undefined }, resultText(t, feedback)) : null);
      }
      if (modal === "import") content.push(h(Modal, { key: "import", className: "dssm-modal-import", title: t("import.title"), closeLabel: t("btn.close"), onClose: dismissForm,
        footer: h(react.Fragment, null, hostButton(t("btn.cancel"), dismissForm, "outline", { pending: busy }), hostButton(t("btn.import.now"), submitImport, "primary", { pending: busy, busy, disabled: !upload || !destinationReady(importDestination, workspaceRows, userDestinations) })) },
        h("input", { ref: importInputRef, className: "dssm-hidden-input", type: "file", disabled: busy, accept: ".zip,.md", onChange: function (event) { selectUploadFiles(event.target.files); event.target.value = ""; } }),
        h("input", { ref: folderInputRef, className: "dssm-hidden-input", type: "file", disabled: busy, multiple: true, webkitdirectory: "", directory: "", onChange: function (event) { selectUploadFiles(event.target.files); event.target.value = ""; } }),
        h("div", { className: "dssm-dropzone", onDragOver: function (event: React.DragEvent<HTMLDivElement>) { event.preventDefault(); event.currentTarget.classList.add("dssm-dropzone-active"); }, onDragLeave: function (event: React.DragEvent<HTMLDivElement>) {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove("dssm-dropzone-active");
        }, onDrop: function (event: React.DragEvent<HTMLDivElement>) { event.preventDefault(); event.currentTarget.classList.remove("dssm-dropzone-active"); void selectDroppedFiles(event.dataTransfer); } },
          h("span", { className: "dssm-dropzone-title" }, t("upload.drop.title")),
          h("span", { className: "dssm-dropzone-copy" }, t("upload.drop.copy")),
          h("div", { className: "dssm-upload-choices" }, h("button", { ref: folderChoiceRef, type: "button", className: "dssm-upload-link" + (busy ? " product-control-pending" : ""), disabled: busy, onClick: function (event: React.MouseEvent<HTMLButtonElement>) { event.stopPropagation(); openNativePicker(folderInputRef); } }, t("btn.folder.pick")), h("span", { className: "dssm-upload-divider" }, "/"), h("button", { ref: importChoiceRef, type: "button", className: "dssm-upload-link" + (busy ? " product-control-pending" : ""), disabled: busy, onClick: function (event: React.MouseEvent<HTMLButtonElement>) { event.stopPropagation(); openNativePicker(importInputRef); } }, t("btn.file.pick")))
        ),
        upload ? h("div", { className: "dssm-file", title: upload.name }, h("span", { className: "dssm-file-kind", "aria-hidden": "true" }, upload.kind === "zip" ? "ZIP" : upload.kind === "folder" ? "DIR" : "MD"), h("span", { className: "dssm-file-name" }, upload.name), h("span", { className: "dssm-file-meta" }, t(countKey("upload.selected", upload.count), { count: upload.count, size: fileSizeText(upload.size) })), h("button", { type: "button", className: "dssm-file-remove" + (busy ? " product-control-pending" : ""), "aria-label": t("upload.remove"), disabled: busy, onClick: clearUploadFiles }, "×")) : null,
        h(DestinationPicker, { t: t, value: importDestination, disabled: busy, allowAgents: true, workspaces: workspaceRows, loading: workspaceList.loading, workspaceError: workspaceList.error ? translateError(t, workspaceList.error) : null, onRetryWorkspaces: function () { if (!inflightRef.current && !readRequests.current.has("workspaces")) void loadWorkspaces(false); }, userDestinations: userDestinations, onChange: function (next: Partial<DestinationValue>) { if (inflightRef.current) return; setImportDestination(Object.assign({}, importDestination, next)); } }),
        writeFeedback(),
        h("div", { className: "dssm-upload-requirements" }, h("div", { className: "dssm-label" }, t("upload.requirements")), h("ul", null, h("li", null, t("upload.requirement.skill")), h("li", null, t("upload.requirement.frontmatter")), h("li", null, t("upload.requirement.copy"))))
      ));
      if (modal === "detail") content.push(h(Modal, { key: "detail", className: "dssm-modal-wide", title: t("detail.title"), closeLabel: t("btn.close"), onClose: function () { setModal(null); } },
        h('div', { ref: detailArea, role: 'region', 'aria-label': t('detail.title'), tabIndex: -1 },
        detailRead?.error !== undefined ? h("div", { className: "dssm-detail", "aria-busy": detailRead.loading },
          h("div", { className: "dssm-feedback dssm-error", role: "alert" }, t("error.action", { error: translateError(t, detailRead.error) })),
          h(PrimitiveButton, { ref: detailRetry, variant: "outline", "aria-disabled": detailRead.loading, "aria-busy": detailRead.loading,
            className: detailRead.loading ? "product-control-pending" : undefined,
            onClick: () => { readDetail(detailRead.target); } }, t("btn.retry")))
          : detail ? h("div", { className: "dssm-detail" }, h("div", { className: "dssm-name" }, detail.declaredName || detail.name), detail.description ? h("p", { className: "dssm-desc" }, detail.description) : null, h("div", { className: "dssm-detail-path" }, detail.path), detail.diagnostics.length ? detail.diagnostics.map(function (item, index) { return h("div", { key: index, className: "dssm-diag" }, t(item.code!, item.params || {})); }) : null, h(SkillBody, { body: detail.body || "", t })) : readLoading(t("loading")))));
      if (modal && typeof modal === "object") {
        const confirmation = modal;
        const trash = confirmation.type === "trash-confirm";
        const submit = () => {
          if (inflightRef.current) return;
          const operation = confirmation.type === "trash-confirm"
            ? post("trashSkill", { target: { root: confirmation.root, name: confirmation.name, ...confirmation.workspace ? { workspace: confirmation.workspace } : {} } }, "result.trashed", { name: confirmation.name })
            : post("deleteTrash", { id: confirmation.id }, "result.deleted", { name: confirmation.name });
          void operation.then(() => { setModal(null); }).catch((_error) => { /* post displays the structured failure in this confirmation. */ });
        };
        content.push(h(Modal, { key: confirmation.type, title: t(trash ? "confirm.trash.title" : "confirm.delete.title"),
          description: t(trash ? "confirm.trash.desc" : "confirm.delete.desc", { name: confirmation.name }), closeLabel: t("btn.close"), onClose: dismissForm,
          footer: h(React.Fragment, null, hostButton(t("btn.cancel"), dismissForm, "outline", { pending: busy }),
            hostButton(t(trash ? "btn.trash" : "btn.delete.forever"), submit, "danger", { pending: busy, busy })) },
          writeFeedback()));
      }
      return h("section", { className: "dssm-section" }, content);
    }

    return SkillManagerSection;
}

/** Register the builtin skills page in the product main area. */
export const inject = ['slots', 'locale', 'remote', 'uiWorkspace'];
export async function apply(ctx: ClientContext, config: { readonly PageAccess?: React.ComponentType<React.PropsWithChildren> } = {}): Promise<() => Promise<void>> {
  const dispose = await ctx.remote.$mount(TYPERT_REMOTE);
  const ui = ctx.inject(['remote.skillsManager'], scope => {
    const apiForSession = (sessionId?: string) => createSkillApi(scope.remote, sessionId);
    const api = apiForSession();
    const SkillManagerSection = createSkillsPage(scope.locale);
    const PageAccess = config.PageAccess ?? react.Fragment;
    const startCreation = () => scope.uiWorkspace.startSession(undefined, { prompt: scope.locale.bind(NS)('creation.prompt'), whenDraftExists: 'append' });
    scope.effect(() => scope.locale.register(NS, DICT));
    scope.slots.inject('main', () => scope.slots.register({
      name: 'main', key: 'deepseek-harness-skills', locale: NS,
    }, props => h(PageAccess, null, h('div', { className: 'product-capability-page' },
      h('div', { className: 'product-capability-content' }, h(SkillManagerSection, { ...props, api, apiForSession, startCreation, t: (key: string, params?: object) => props.t(key, { ...params }) }))))));
  });
  try { await ui; } catch (error) { await ui.dispose(); await dispose(); throw error; }
  return async () => { await ui.dispose(); await dispose(); };
}
