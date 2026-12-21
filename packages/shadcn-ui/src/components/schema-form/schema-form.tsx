import { createContext, useContext, useId, useState } from 'react'
import { Button } from '../ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible'
import { Label } from '../ui/label'
import { ChevronDown, ExternalLink, Plus, Trash2 } from '@/icons/hugeicons'
import { Control, Selection } from './controls'
import {
  activeField,
  change,
  childPath,
  dependencies,
  initialValue,
  isObject,
  resolveSchemaForm,
  variants,
  visible
} from './model'
import { translations } from './messages'
import type { SchemaFormField, SchemaFormProps, SchemaFormValues, SchemaWidgetProps } from './types'

type FormContext = Pick<SchemaFormProps, 'widgets' | 'renderVariablePicker' | 'deferRequiredErrors'> & {
  context: SchemaFormValues
  errors: ReturnType<typeof resolveSchemaForm>['errors']
  messages: ReturnType<typeof translations>
}
const Form = /* @__PURE__ */ createContext<FormContext | undefined>(undefined)
function useForm() {
  const form = useContext(Form)
  if (!form) throw Error('SchemaForm')
  return form
}

type FieldsProps = {
  schema: SchemaFormField
  model: SchemaFormValues
  path: string
  disabled: boolean
  onChange: (next: SchemaFormValues) => void
  include?: SchemaFormProps['include']
  columns?: number
}

function Fields({ schema, model, path, disabled, onChange, include, columns }: FieldsProps) {
  const { context } = useForm()
  const count = Math.min(4, Math.max(1, Math.trunc(schema['x-ui']?.cols ?? columns ?? 1)))
  const grid = ['', '', '@md:grid-cols-2', '@md:grid-cols-3', '@md:grid-cols-4'][count]
  const children = Object.entries(schema.properties ?? {}).filter(
    ([key, field]) => (!include || include(field, key)) && visible(field, model, context)
  )
  if (!children.length) return null
  return (
    <div className="@container min-w-0">
      <div className={`grid min-w-0 grid-cols-1 items-start gap-4 ${grid}`}>
        {children.map(([key, field]) => {
          const span = Math.min(
            count,
            field['x-ui']?.span ?? (children.length === 1 || field.properties || field.items ? count : 1)
          )
          const width = ['', '', '@md:col-span-2', '@md:col-span-3', '@md:col-span-4'][span] ?? ''
          return (
            <div className={`min-w-0 ${width}`} key={key}>
              <Property
                name={key}
                field={field}
                model={model}
                path={childPath(path, key)}
                value={Object.prototype.hasOwnProperty.call(model, key) ? model[key] : undefined}
                required={!!schema.required?.includes(key)}
                disabled={disabled}
                onChange={(v) => onChange(change(model, key, v))}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ArrayItems({
  field,
  value,
  model,
  path,
  disabled,
  onChange,
  title
}: SchemaWidgetProps & { model: SchemaFormValues }) {
  const {
    messages: { t, itemTitle }
  } = useForm()
  const list: unknown[] = Array.isArray(value) ? value : []
  const item = field.items
  const [version, refresh] = useState(0)
  if (!item) return null
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      {list.map((entry, index) => {
        const label = itemTitle(index)
        return (
          <div key={version + '-' + index} className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted-foreground">{label}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={[t.remove, title, index + 1].join(' · ')}
                className="text-muted-foreground hover:text-destructive"
                onClick={() => {
                  refresh((v) => v + 1)
                  onChange(list.filter((_, i) => index !== i))
                }}
              >
                <Trash2 />
              </Button>
            </div>
            <Property
              name={label}
              field={item}
              value={entry}
              path={childPath(path, index)}
              model={model}
              required
              disabled={disabled}
              arrayItem
              onChange={(next) => onChange(list.map((v, i) => (i === index ? next : v)))}
            />
          </div>
        )
      })}
      <Button
        type="button"
        variant="outline"
        className="justify-self-start"
        disabled={disabled || list.length >= (field.maxItems ?? Infinity)}
        aria-label={t.add + ' · ' + title}
        onClick={() => onChange([...list, initialValue(item)])}
      >
        <Plus />
        {t.add}
      </Button>
    </div>
  )
}

type PropertyProps = Pick<SchemaWidgetProps, 'path' | 'field' | 'required' | 'disabled' | 'onChange' | 'value'> & {
  model: SchemaFormValues
  name: string
  arrayItem?: boolean
}

function Property({
  field,
  model,
  value,
  path,
  required,
  disabled: parentDisabled,
  onChange,
  name,
  arrayItem
}: PropertyProps) {
  const { context, errors, messages, widgets, renderVariablePicker, deferRequiredErrors } = useForm()
  const [blurred, setBlurred] = useState(false)
  const { t, local, issue } = messages
  const id = useId()
  const ui = field['x-ui']
  const component = ui?.component
  if (ui?.storedSecret) required = ui.storedSecret === 'replace' || value !== undefined
  const disabled = parentDisabled || !!field.readOnly || field.const !== undefined || ui?.inputs?.editable === false
  const title = local(ui?.title ?? ui?.label ?? field.title, name)
  const description = local(ui?.description ?? field.description)
  const help = local(ui?.help)
  const validationError = errors.get(path)
  const error = deferRequiredErrors && !blurred && validationError?.code === 'required' ? undefined : validationError
  const widget =
    component && widgets && Object.prototype.hasOwnProperty.call(widgets, component) ? widgets[component] : undefined
  const props: SchemaWidgetProps = {
    field,
    title,
    path,
    required,
    disabled,
    value,
    onChange,
    context,
    dependencies: dependencies(field, model, context)
  }
  const node = activeField(field, value)
  const branches = variants(field)
  const group = !widget && !!Object.keys(node.properties ?? {}).length && component !== 'json'
  const list = !widget && !!field.items && !field.enum && component !== 'json'
  const toggle =
    !widget && !field.enum && (field.type === 'boolean' || component === 'checkbox' || component === 'switch')
  const label = (
    <div className="flex min-w-0 items-center gap-1.5">
      <Label htmlFor={id} className="min-w-0 leading-normal wrap-anywhere">
        {title}
        {required && (
          <span aria-hidden className="text-destructive">
            *
          </span>
        )}
      </Label>
      {/^https?:\/\//i.test(help) && (
        <Button asChild variant="ghost" size="icon-xs">
          <a href={help} target="_blank" rel="noopener noreferrer" aria-label={t.help + ' · ' + title}>
            <ExternalLink />
          </a>
        </Button>
      )}
    </div>
  )
  const body = group && (
    <Fields schema={node} model={isObject(value) ? value : {}} path={path} disabled={disabled} onChange={onChange} />
  )
  const control = <Control {...props} {...messages} id={id} invalid={!!error} />
  const children = widget ? (
    <div
      className="grid min-w-0 grid-cols-1 gap-2"
      ref={(el) => {
        if (el) el.inert = disabled
      }}
    >
      {widget(props)}
    </div>
  ) : list ? (
    <ArrayItems {...props} model={model} />
  ) : group ? (
    body
  ) : (
    control
  )
  return (
    <div
      data-slot="schema-field"
      data-path={path}
      onBlur={deferRequiredErrors && !blurred ? () => setBlurred(true) : undefined}
      className="grid min-w-0 grid-cols-1 content-start gap-2 text-sm wrap-anywhere"
    >
      {branches.length > 0 && !widget ? (
        <>
          {label}
          <Selection
            id={id}
            title={title}
            value={branches.findIndex((branch) => branch.schema === node)}
            choices={branches.map((branch) => local(branch.schema.title, String(branch.value)))}
            disabled={disabled}
            placeholder={t.variant}
            invalid={!!error}
            optional={required ? undefined : t.clear}
            select={(index) =>
              onChange(index < 0 ? undefined : { [branches[index].discriminator]: branches[index].value })
            }
          />
          {body}
        </>
      ) : group && !arrayItem ? (
        <Collapsible defaultOpen className="grid min-w-0 grid-cols-1 gap-2">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className="group h-auto min-h-9 w-full justify-start bg-muted/50 py-2 text-left whitespace-normal"
            >
              {title}
              {required && (
                <span aria-hidden className="text-destructive">
                  *
                </span>
              )}
              <ChevronDown className="ml-auto shrink-0 transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="min-w-0 border-l pl-3">{body}</CollapsibleContent>
        </Collapsible>
      ) : toggle ? (
        <div className="flex min-h-9 items-center justify-between gap-3">
          {label}
          {control}
        </div>
      ) : (
        <>
          {!widget && !arrayItem && label}
          {children}
        </>
      )}
      {error && (
        <p role="alert" className="text-xs leading-relaxed text-destructive">
          {issue(error)}
        </p>
      )}
      {description && <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>}
      {ui?.variable && !disabled && renderVariablePicker?.(props)}
    </div>
  )
}

/** A controlled form without a submit button. Use resolveSchemaForm when committing the draft. */
export function SchemaForm({
  schema,
  value,
  onChange,
  widgets,
  context = {},
  deferRequiredErrors,
  locale,
  disabled = false,
  columns,
  include,
  renderVariablePicker
}: SchemaFormProps) {
  const { values, errors } = resolveSchemaForm(schema, value, context)
  return (
    <Form.Provider
      value={{ widgets, context, errors, messages: translations(locale), renderVariablePicker, deferRequiredErrors }}
    >
      <Fields
        schema={schema}
        model={values}
        path=""
        disabled={disabled}
        onChange={onChange}
        columns={columns}
        include={include}
      />
    </Form.Provider>
  )
}
