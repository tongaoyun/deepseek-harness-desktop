import { TEAM_CSS } from './team-style.ts'
import { DISCOVERY_CSS } from './expert-discovery.ts'
import { EXPERT_DIVISION_ORDER } from '../names.ts'
import { PLUGIN_UI_CSS } from './plugin-ui.ts'
import { inputTriggerSourceId } from './expert-mentions.ts'

// @ 菜单里使用稳定分区 ID；这里放开名称列，让带图标的专家名称整行显示。
const EXPERT_MENU_ITEM_SELECTORS = EXPERT_DIVISION_ORDER
  .map((division) => inputTriggerSourceId(division))
  .map((name) => `[role="listbox"] div[data-source=${JSON.stringify(name)}] ~ button`)
const MENU_NAME_OVERRIDE = EXPERT_MENU_ITEM_SELECTORS
  .map((selector) => `${selector} span:last-child`)
  .join(',')
const EXPERT_MENU_NAME_STYLE = 'flex:1 1 auto;max-width:none;min-width:0'
/** 对话选择浮层与原生 Modal 共用层级，后打开的详情和确认位于上层。 */
const COMPOSER_CSS = '.aag-menu.aag-discovery{position:fixed;position-anchor:var(--dsh-expert-anchor);top:max(12px,var(--dsh-frame-overlay-top,12px));left:max(12px,anchor(left));right:12px;bottom:max(12px,calc(anchor(top) + 4px));align-self:safe end;justify-self:start;height:fit-content;position-try-fallbacks:--dsh-expert-wide;}@position-try --dsh-expert-wide{left:12px;right:12px;justify-self:safe end;}.aag-btn-wrap{anchor-name:var(--dsh-expert-anchor);position:relative;order:1;display:inline-flex;flex:0 0 auto}.aag-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 8px;white-space:nowrap;border:none;border-radius:999px;corner-shape:round;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;font-weight:500;cursor:pointer}.aag-btn:hover,.aag-btn[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.aag-btn:focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:2px}.aag-btn>svg{flex:none}.aag-menu{position:fixed;box-sizing:border-box;padding:4px;display:flex;flex-direction:column;gap:0;width:300px;max-width:360px;max-height:calc(100dvh - 24px);overflow-y:auto;--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);z-index:1000}.aag-menu-title{padding:8px 10px;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}.aag-menu-item{display:flex;align-items:center;gap:8px;width:100%;min-height:40px;padding:8px 10px;border:none;border-radius:var(--dsw-radius-md,10px);background:transparent;cursor:pointer;text-align:left;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);box-sizing:border-box}.aag-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover)}.aag-menu-empty{padding:8px 10px;color:var(--dsw-alias-label-secondary);font-size:13px}'
const SETTINGS_CSS = `
.aag-section{box-sizing:border-box;display:flex;min-width:0;width:100%;flex-direction:column;gap:16px;padding:0 0 32px;color:var(--dsw-alias-label-primary)}
.aag-note{overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;text-overflow:ellipsis;white-space:nowrap}
.aag-error{color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:20px}
.aag-directory-feedback{display:flex;align-items:center;gap:8px;min-height:40px}.aag-directory-feedback>.aag-editor-feedback{flex:1}.aag-directory-feedback .aag-error>p{margin:0}
.aag-filters{display:flex;align-items:flex-end;gap:10px;width:100%;min-width:0;max-width:100%}
.aag-field{display:flex;min-width:0;flex:1;flex-direction:column;gap:6px}
.aag-field-source,.aag-field-category,.aag-field-status{flex:0 0 auto;width:auto;max-width:100%}
.aag-field-search{flex:1 1 0;min-width:0;max-width:100%}
.aag-search-wrap{display:flex;align-items:center;width:100%;min-width:0;max-width:100%}
.aag-search{box-sizing:border-box;width:100%;min-width:0;max-width:100%}
@media (max-width:560px){.aag-filters{flex-direction:column;align-items:stretch}.aag-field-category,.aag-field-search{flex:none}}
`
// 虚拟列表行高与卡片和间距保持一致。
export const EXPERT_CARD_GAP = 16
export const EXPERT_CARD_HEIGHT = 206

const CARD_SETTINGS_CSS = `
.aag-section{container-type:inline-size}
.aag-card-action:focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:2px}
.aag-card-filters{align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:8px 12px;min-width:0}
.aag-filter-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-left:auto;flex:0 1 auto;max-width:100%}
.aag-icon-btn{box-sizing:border-box;width:22px!important;min-width:22px!important;height:22px!important;padding:0!important;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;justify-content:center}
.aag-icon-btn svg{display:block;width:16px;height:16px}
.aag-icon-btn:hover:not(:disabled):not(.is-danger){color:var(--dsw-alias-link)!important;border-color:var(--dsw-alias-link)!important;background:transparent!important}
.aag-card-filters .aag-field-source,.aag-card-filters .aag-field-category,.aag-card-filters .aag-field-status{flex:0 0 auto;width:auto;max-width:none}
.aag-card-filters .aag-field-search{flex:1 1 0;min-width:0}
.aag-card-filters .aag-field>span{display:inline-flex;width:auto;max-width:none}
@media(max-width:560px){.aag-card-filters{flex-direction:row;align-items:stretch;gap:8px}.aag-card-filters .aag-field{flex:1 1 120px;width:auto}.aag-card-filters .aag-field-search{flex:1 1 100%}.aag-filter-actions{margin-left:0}}
.aag-search-wrap{display:flex;align-items:center;width:100%;min-width:0;max-width:100%}
.aag-search-wrap>.aag-search{width:100%;min-width:0;max-width:100%}
.aag-search-wrap>.aag-search input::placeholder{color:var(--dsw-alias-label-dimmed)}
.aag-categories{display:flex;flex-wrap:wrap;gap:6px;min-width:0;padding:2px 0 6px}
.aag-category{flex:none;min-height:36px;padding:6px 12px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.aag-category:hover,.aag-category[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.aag-category[aria-pressed="true"]{font-weight:600}
.aag-category:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.aag-expert-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:2px}
.aag-expert-window{--aag-card-columns:2;position:relative;display:grid;grid-template-columns:repeat(var(--aag-card-columns),minmax(0,1fr));column-gap:${EXPERT_CARD_GAP}px;margin-top:2px;overflow-anchor:none}.aag-expert-window>[role=listitem]{position:absolute;left:0;right:0}
.aag-expert-card{display:flex;flex-direction:column;box-sizing:border-box;min-width:0;height:${EXPERT_CARD_HEIGHT}px;min-height:${EXPERT_CARD_HEIGHT}px;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1)}
.aag-expert-card:hover{border-color:var(--dsw-alias-border-l3)}
.aag-card-body{display:flex;flex:1;flex-direction:column;gap:14px;min-width:0;padding:20px 20px 8px;box-sizing:border-box}
.aag-card-header{display:grid;min-width:0;grid-template-columns:52px minmax(0,1fr);column-gap:14px;align-items:center}
.aag-expert-avatar{display:block;width:52px;height:52px;border:0;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3);object-fit:cover;object-position:center 20%}
.aag-card-identity{display:flex;min-width:0;flex-direction:column;gap:5px}
.aag-card-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:17px;font-weight:600;line-height:24px}
.aag-card-division{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.aag-division-pill{display:inline-flex;align-items:center;min-height:22px;padding:1px 8px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:12px}
.aag-card-description{display:-webkit-box;margin:0;overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.aag-card-actions{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 16px 12px}
.aag-card-action{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:0 1 auto;min-width:28px;min-height:28px;padding:2px 6px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
.aag-card-action-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aag-card-action svg{flex:none;width:15px;height:15px}
.aag-card-action:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.aag-card-action:disabled{opacity:.5;cursor:default}
.aag-card-action-danger{color:var(--dsw-alias-state-error-primary)}
.aag-card-action-danger:hover:not(:disabled){color:var(--dsw-alias-state-error-primary)}
.aag-switch{display:flex;align-items:center;gap:6px;margin-left:auto;flex:none}
.aag-switch-state{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;white-space:nowrap}
@container(max-width:700px){.aag-card-action-text{display:none}}
.aag-prompt-modal{max-height:100%;overflow-wrap:anywhere}
.aag-prompt-modal>div:last-child{flex-shrink:0}
.aag-prompt-content{flex:1;min-height:0;overflow:hidden}
.aag-prompt-content>div:first-child{flex-shrink:0}
.aag-prompt-content>div:last-child{flex:1;min-height:0;overflow:hidden}
.aag-prompt-body{display:block;box-sizing:border-box;height:min(560px,calc(100vh - 220px));min-height:0;margin:0;padding:12px 14px;resize:none;overflow:auto;overscroll-behavior:contain;white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;line-height:1.75;letter-spacing:0.01em;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);border-radius:var(--dsw-radius-md,12px)}
.aag-prompt-body::-webkit-scrollbar{width:6px;height:6px}
.aag-prompt-body::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:999px}
.aag-prompt-body:focus,.aag-prompt-body:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:none;box-shadow:none}
@container (max-width:519px){.aag-expert-grid{grid-template-columns:1fr}.aag-expert-window{--aag-card-columns:1}}
@container (max-width:430px){.aag-card-body{padding:16px 16px 8px}.aag-card-actions{gap:4px}.aag-switch-state{display:none}}
`


export const CSS = PLUGIN_UI_CSS + TEAM_CSS + COMPOSER_CSS + SETTINGS_CSS + CARD_SETTINGS_CSS + DISCOVERY_CSS
  + MENU_NAME_OVERRIDE + `{${EXPERT_MENU_NAME_STYLE}}`
