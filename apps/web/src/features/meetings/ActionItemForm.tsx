import { useState, type FormEvent } from 'react'
import { Button } from '../../shared/ui/Button'
import type { ActionItem } from '../../shared/api/schemas'

interface ActionItemFormProps {
  initialValue?: ActionItem
  isSaving: boolean
  onSave: (value: { task: string; assignee: string | null; dueDateText: string | null }) => void | Promise<void>
  onCancel?: () => void
}

export function ActionItemForm({ initialValue, isSaving, onSave, onCancel }: ActionItemFormProps) {
  const [task, setTask] = useState(initialValue?.task ?? '')
  const [assignee, setAssignee] = useState(initialValue?.assignee ?? '')
  const [dueDateText, setDueDateText] = useState(initialValue?.dueDateText ?? '')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalizedTask = task.trim()
    if (!normalizedTask) return
    void Promise.resolve(onSave({
      task: normalizedTask,
      assignee: assignee.trim() || null,
      dueDateText: dueDateText.trim() || null,
    })).catch(() => undefined)
  }

  return (
    <form onSubmit={submit} className="grid gap-4 border border-line bg-surface-soft p-4">
      <div>
        <label htmlFor={`task-${initialValue?.id ?? 'new'}`} className="mb-1.5 block text-sm font-semibold text-muted">Pendiente</label>
        <input
          id={`task-${initialValue?.id ?? 'new'}`}
          className="field-control"
          maxLength={500}
          required
          value={task}
          onChange={(event) => setTask(event.target.value)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`assignee-${initialValue?.id ?? 'new'}`} className="mb-1.5 block text-sm font-semibold text-muted">Persona asignada</label>
          <input
            id={`assignee-${initialValue?.id ?? 'new'}`}
            className="field-control"
            maxLength={120}
            value={assignee}
            onChange={(event) => setAssignee(event.target.value)}
            placeholder="Opcional"
          />
        </div>
        <div>
          <label htmlFor={`due-date-${initialValue?.id ?? 'new'}`} className="mb-1.5 block text-sm font-semibold text-muted">Fecha como se dijo</label>
          <input
            id={`due-date-${initialValue?.id ?? 'new'}`}
            className="field-control"
            maxLength={80}
            value={dueDateText}
            onChange={(event) => setDueDateText(event.target.value)}
            placeholder="Ej. el viernes"
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={isSaving || !task.trim()}>
          {isSaving ? 'Guardando…' : initialValue ? 'Guardar cambios' : 'Agregar pendiente'}
        </Button>
        {onCancel ? <Button type="button" variant="quiet" disabled={isSaving} onClick={onCancel}>Cancelar</Button> : null}
      </div>
    </form>
  )
}
