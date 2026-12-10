/** Office-owned fallback selection for both content loading and presentation. */

/** Registry and slot key for Office documents. */
export const OFFICE_BODY_ID = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/office'

/**
 * Select the existing renderer after native Office preview is unavailable or fails.
 * @param path - Decoded source file path.
 * @returns Workbook bytes for XLSX and XLS; converted PDF for Word and PowerPoint.
 */
export function officeFallback(path: string): 'spreadsheet' | 'pdf' {
  return /\.xlsx?$/i.test(path) ? 'spreadsheet' : 'pdf'
}
