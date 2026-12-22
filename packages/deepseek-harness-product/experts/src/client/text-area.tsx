/** Multi-line input in the product's field style. */
import { forwardRef, type TextareaHTMLAttributes } from 'react'
import clsx from 'clsx'
import css from './Experts.module.css'

/** Native textarea attributes with three visible rows by default. */
export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea(
  { rows = 3, className, ...props }, ref,
) {
  return <textarea {...props} ref={ref} rows={rows} className={clsx(css.textarea, className)} />
})
