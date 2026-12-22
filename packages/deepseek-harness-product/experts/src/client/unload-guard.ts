import { useEffect } from 'react'

/** 防止刷新窗口丢失编辑内容或中断尚未确认的写入。
 * @param unresolved 是否存在未保存内容或在途操作。
 */
export function useUnloadGuard(unresolved: boolean): void {
  useEffect(() => {
    if (!unresolved) return
    const preventUnload = (event: BeforeUnloadEvent): void => { event.preventDefault() }
    window.addEventListener('beforeunload', preventUnload)
    return () => { window.removeEventListener('beforeunload', preventUnload) }
  }, [unresolved])
}
