import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
} from '@dnd-kit/core'
import RichTextField from './RichTextField.jsx'
import { Check, Copy, Drama, FileDown, FileJson, FileUp, Printer } from 'lucide-react'
import {
  CATEGORIES,
  ROLES,
  INTRO_TEXT,
  NOTE_FIELDS,
  STORAGE_KEY,
  NOTES_STORAGE_KEY,
} from './data.js'
import {
  buildJson,
  buildMarkdown,
  copyText,
  downloadText,
} from './exportUtils.js'
import { importFromJson } from './importUtils.js'

const emptyNotes = () =>
  NOTE_FIELDS.reduce((acc, f) => ({ ...acc, [f.id]: '' }), {})

function loadNotes() {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY)
    if (!raw) return emptyNotes()
    const parsed = JSON.parse(raw)
    const base = emptyNotes()
    for (const f of NOTE_FIELDS) {
      if (typeof parsed[f.id] === 'string') base[f.id] = parsed[f.id]
    }
    return base
  } catch {
    return emptyNotes()
  }
}

const emptyState = () =>
  CATEGORIES.reduce((acc, c) => ({ ...acc, [c.id]: [] }), {})

// Phones, tablets, and narrow windows use tap-to-add instead of drag and drop.
const TAP_MODE_QUERY = '(max-width: 900px), (pointer: coarse)'

function useMediaQuery(query) {
  const getMatch = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false
  const [matches, setMatches] = useState(getMatch)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const mql = window.matchMedia(query)
    const onChange = () => setMatches(mql.matches)
    onChange()
    mql.addEventListener?.('change', onChange)
    return () => mql.removeEventListener?.('change', onChange)
  }, [query])
  return matches
}

function placedTitle(placedCount) {
  return `Placed in ${placedCount} categor${placedCount === 1 ? 'y' : 'ies'}`
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyState()
    const parsed = JSON.parse(raw)
    // Merge onto a fresh empty state so any new/renamed category is handled
    // gracefully and only known roles survive a data change.
    const base = emptyState()
    for (const c of CATEGORIES) {
      if (Array.isArray(parsed[c.id])) {
        base[c.id] = parsed[c.id].filter((r) => ROLES.includes(r))
      }
    }
    return base
  } catch {
    return emptyState()
  }
}

// A role chip living in the role bank — draggable source.
function BankRole({ role, placedCount }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `bank:${role}`,
    data: { role },
  })
  return (
    <button
      ref={setNodeRef}
      className={`chip chip--bank${isDragging ? ' chip--dragging' : ''}${
        placedCount > 0 ? ' chip--placed' : ''
      }`}
      {...listeners}
      {...attributes}
      title={placedCount > 0 ? placedTitle(placedCount) : 'Drag into a category'}
    >
      <span className="chip__label">{role}</span>
      {placedCount > 0 && <span className="chip__badge">{placedCount}</span>}
    </button>
  )
}

// A role chip in the role bank on touch/narrow screens — tap to select.
function TapBankRole({ role, placedCount, selected, onToggle }) {
  return (
    <button
      type="button"
      className={`chip chip--bank chip--tap${selected ? ' chip--selected' : ''}${
        placedCount > 0 ? ' chip--placed' : ''
      }`}
      aria-pressed={selected}
      title={placedCount > 0 ? placedTitle(placedCount) : undefined}
      onClick={() => onToggle(role)}
    >
      {selected && <Check className="chip__check" size={14} aria-hidden="true" />}
      <span className="chip__label">{role}</span>
      {placedCount > 0 && <span className="chip__badge">{placedCount}</span>}
    </button>
  )
}

// Fixed bottom tray for tap mode: the four buckets are always within reach,
// so choosing a destination never means scrolling away from the role bank.
function TapTray({ selected, state, onAdd, onClear, toast, onUndo }) {
  if (selected.length === 0 && !toast) return null
  return (
    <div className="tray" role="region" aria-label="Add selected roles">
      {selected.length > 0 ? (
        <>
          <div className="tray__header">
            <p className="tray__summary">
              <strong>{selected.length}</strong> selected · add to:
            </p>
            <button type="button" className="tray__clear" onClick={onClear}>
              Clear
            </button>
          </div>
          <div className="tray__buckets">
            {CATEGORIES.map((category) => {
              const roles = state[category.id]
              const newCount = selected.filter((r) => !roles.includes(r)).length
              return (
                <button
                  type="button"
                  key={category.id}
                  className="tray__bucket"
                  aria-label={`Add ${selected.length} selected to ${category.title}`}
                  disabled={newCount === 0}
                  onClick={() => onAdd(category.id)}
                >
                  <span className="tray__bucket-title">{category.shortTitle}</span>
                  <span className="tray__bucket-count">{roles.length}</span>
                </button>
              )
            })}
          </div>
        </>
      ) : (
        <div className="tray__toast" role="status">
          <p className="tray__toast-text">{toast.message}</p>
          <button type="button" className="tray__undo" onClick={onUndo}>
            Undo
          </button>
        </div>
      )}
    </div>
  )
}

// A role chip that has been placed in a category — removable.
function PlacedRole({ role, categoryId, onRemove }) {
  return (
    <span className="chip chip--placed-in-cat">
      <span className="chip__label">{role}</span>
      <button
        className="chip__remove"
        aria-label={`Remove ${role} from this category`}
        onClick={() => onRemove(categoryId, role)}
      >
        ×
      </button>
    </span>
  )
}

function CategoryColumn({ category, roles, onRemove, isOver, setNodeRef, tapMode }) {
  return (
    <section
      ref={setNodeRef}
      className={`column${isOver ? ' column--over' : ''}`}
      aria-label={category.title}
    >
      <header className="column__header">
        <h2 className="column__title">{category.title}</h2>
        <span className="column__count">{roles.length}</span>
      </header>
      <div className="column__body">
        {roles.length === 0 ? (
          <p className="column__empty">
            {tapMode ? 'Select roles, then tap this category below' : 'Drag roles here'}
          </p>
        ) : (
          <div className="chip-wrap">
            {roles.map((role) => (
              <PlacedRole
                key={role}
                role={role}
                categoryId={category.id}
                onRemove={onRemove}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

// Wrapper so each column can register its own droppable node.
function DroppableColumn(props) {
  const { setNodeRef, isOver } = useDroppable({ id: props.category.id })
  return <CategoryColumn {...props} setNodeRef={setNodeRef} isOver={isOver} />
}

export default function App() {
  const [state, setState] = useState(loadState)
  const [activeRole, setActiveRole] = useState(null)
  const [notes, setNotes] = useState(loadNotes)
  const [copied, setCopied] = useState(false)
  const [editorVersion, setEditorVersion] = useState(0)
  const importVersion = useRef(0)
  const tapMode = useMediaQuery(TAP_MODE_QUERY)
  const [selected, setSelected] = useState([])
  const [toast, setToast] = useState(null)

  // Hide the "Added…" confirmation after a few seconds.
  useEffect(() => {
    if (!toast) return undefined
    const id = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(id)
  }, [toast])

  // Leaving tap mode (e.g. rotating a tablet) drops any half-made selection.
  useEffect(() => {
    if (!tapMode) {
      setSelected([])
      setToast(null)
    }
  }, [tapMode])

  useEffect(() => {
    if (Object.values(state).some((roles) => roles.length > 0)) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  }, [state])

  useEffect(() => {
    if (Object.values(notes).some(Boolean)) {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes))
    } else {
      localStorage.removeItem(NOTES_STORAGE_KEY)
    }
  }, [notes])

  // Stable identity so each editor's onUpdate closure never goes stale.
  const handleNoteChange = useCallback((id, html) => {
    setNotes((prev) => ({ ...prev, [id]: html }))
  }, [])

  const placedCounts = useMemo(() => {
    const counts = {}
    for (const roles of Object.values(state)) {
      for (const role of roles) counts[role] = (counts[role] || 0) + 1
    }
    return counts
  }, [state])

  const totalPlaced = useMemo(
    () => Object.values(state).reduce((n, r) => n + r.length, 0),
    [state],
  )

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 8 },
    }),
    useSensor(KeyboardSensor),
  )

  function handleDragStart(event) {
    setActiveRole(event.active.data.current?.role ?? null)
  }

  function handleDragEnd(event) {
    setActiveRole(null)
    const { active, over } = event
    if (!over) return
    const role = active.data.current?.role
    const categoryId = over.id
    if (!role || !state[categoryId]) return
    setState((prev) => {
      if (prev[categoryId].includes(role)) return prev // already there, no dupes
      return { ...prev, [categoryId]: [...prev[categoryId], role] }
    })
  }

  function toggleSelected(role) {
    setToast(null)
    setSelected((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    )
  }

  function handleTapAdd(categoryId) {
    const category = CATEGORIES.find((c) => c.id === categoryId)
    const toAdd = selected.filter((r) => !state[categoryId].includes(r))
    if (!category || toAdd.length === 0) return
    const previous = state
    setState({ ...state, [categoryId]: [...state[categoryId], ...toAdd] })
    setSelected([])
    setToast({
      message: `Added ${toAdd.length} role${toAdd.length === 1 ? '' : 's'} to “${category.title}”`,
      previous,
      previousSelected: selected,
    })
  }

  function handleUndo() {
    if (!toast) return
    setState(toast.previous)
    setSelected(toast.previousSelected)
    setToast(null)
  }

  function handleRemove(categoryId, role) {
    setState((prev) => ({
      ...prev,
      [categoryId]: prev[categoryId].filter((r) => r !== role),
    }))
  }

  function resetResponses() {
    importVersion.current += 1
    setState(emptyState())
    setNotes(emptyNotes())
    setActiveRole(null)
    setSelected([])
    setToast(null)
    setCopied(false)
    setEditorVersion((version) => version + 1)
  }

  function handleReset() {
    if (
      window.confirm(
        'Clear every category and all notes and start over? This cannot be undone.',
      )
    ) {
      resetResponses()
    }
  }

  function handleClearLocalData() {
    if (!window.confirm(
      'Clear all roles and notes saved in this browser? This cannot be undone. ' +
      'Downloaded files, printed copies, and clipboard contents will not be removed.',
    )) return

    localStorage.removeItem(STORAGE_KEY)
    localStorage.removeItem(NOTES_STORAGE_KEY)
    resetResponses()
  }

  async function handleCopyMarkdown() {
    const ok = await copyText(buildMarkdown(state, notes))
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  function handleDownloadMarkdown() {
    downloadText('role-profiles.md', buildMarkdown(state, notes), 'text/markdown')
  }

  function handleDownloadJson() {
    downloadText('role-profiles.json', buildJson(state, notes), 'application/json')
  }

  const fileInputRef = useRef(null)

  const hasAnyData = useMemo(
    () =>
      totalPlaced > 0 ||
      Object.values(notes).some((n) => n && n.replace(/<[^>]+>/g, '').trim()),
    [totalPlaced, notes],
  )

  function handleImportClick() {
    fileInputRef.current?.click()
  }

  function handleImportFile(event) {
    const file = event.target.files?.[0]
    event.target.value = '' // allow re-importing the same file
    if (!file) return
    const version = ++importVersion.current
    file.text().then((text) => {
      if (version !== importVersion.current) return
      if (
        hasAnyData &&
        !window.confirm(
          'Replace your current roles and notes with the imported file?',
        )
      ) {
        return
      }
      const result = importFromJson(text)
      if (!result.ok) {
        window.alert(`Could not import: ${result.error}`)
        return
      }
      setState(result.state)
      setNotes(result.notes)
      setSelected([])
      setToast(null)
    })
  }

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveRole(null)}
    >
      <div className={`app${tapMode ? ' app--tap' : ''}${
        tapMode && (selected.length > 0 || toast) ? ' app--tray-open' : ''
      }`}>
        <header className="app__intro">
          <div className="app__intro-inner">
            <div className="app__intro-top">
              <p className="app__eyebrow">
                A drama therapy self-reflection exercise
              </p>
              <div
                className="app__actions"
                role="toolbar"
                aria-label="Import, export, and print"
              >
                <button
                  type="button"
                  className="btn--icon"
                  data-tooltip="Import a saved JSON file"
                  aria-label="Import a saved JSON file"
                  onClick={handleImportClick}
                >
                  <FileUp size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn--icon"
                  data-tooltip={copied ? 'Copied as Markdown' : 'Copy roles and notes as Markdown'}
                  aria-label={copied ? 'Copied as Markdown' : 'Copy roles and notes as Markdown'}
                  onClick={handleCopyMarkdown}
                >
                  {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className="btn--icon"
                  data-tooltip="Download roles and notes as Markdown"
                  aria-label="Download roles and notes as Markdown"
                  onClick={handleDownloadMarkdown}
                >
                  <FileDown size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn--icon"
                  data-tooltip="Download roles and notes as JSON"
                  aria-label="Download roles and notes as JSON"
                  onClick={handleDownloadJson}
                >
                  <FileJson size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn--icon"
                  data-tooltip="Print roles and notes"
                  aria-label="Print roles and notes"
                  onClick={() => window.print()}
                >
                  <Printer size={16} aria-hidden="true" />
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                style={{ display: 'none' }}
                aria-hidden="true"
                tabIndex={-1}
              />
            </div>
            <h1 className="app__title">
              <Drama className="app__title-icon" size={32} aria-hidden="true" />
              <span>Role Profiles</span>
            </h1>
            <p className="app__instruction">{INTRO_TEXT}</p>
            <p className="app__source">
              <a href="https://github.com/heron--/role-profiles" target="_blank" rel="noopener noreferrer">
                View the source on GitHub
              </a>
            </p>
            <section className="privacy" aria-labelledby="privacy-title">
              <div className="privacy__content">
                <h2 id="privacy-title" className="privacy__title">
                  Your responses stay on this device
                </h2>
                <p className="privacy__text">
                  Your roles and notes are saved only in this browser on this
                  device. This app never uploads or shares your responses. Other
                  people using the same browser on this device may be able to see
                  them. Clear your local data when you finish on a shared device.
                </p>
              </div>
              <button
                type="button"
                className="btn btn--ghost privacy__clear"
                onClick={handleClearLocalData}
              >
                Clear local data
              </button>
            </section>
          </div>
        </header>

        <main className="app__main">
          <aside className="bank">
            <div className="bank__header">
              <h2 className="bank__title">Role Bank</h2>
              <button
                className="btn btn--ghost"
                onClick={handleReset}
                title="Clear all categories and notes"
                aria-label="Reset all categories and notes"
              >
                Reset all
              </button>
            </div>
            {tapMode ? (
              <p className="bank__hint">
                Tap one or more roles to select them, then tap a category at the
                bottom of the screen to add them. Select × next to a role in a
                category to remove it.
              </p>
            ) : (
              <p className="bank__hint">
                Drag roles from this list into the categories. Select × next to a
                role in a category to remove it.
              </p>
            )}
            <div className="chip-wrap bank__chips">
              {ROLES.map((role) =>
                tapMode ? (
                  <TapBankRole
                    key={role}
                    role={role}
                    placedCount={placedCounts[role] || 0}
                    selected={selected.includes(role)}
                    onToggle={toggleSelected}
                  />
                ) : (
                  <BankRole
                    key={role}
                    role={role}
                    placedCount={placedCounts[role] || 0}
                  />
                ),
              )}
            </div>
          </aside>

          <div className="board">
            {CATEGORIES.map((category) => (
              <DroppableColumn
                key={category.id}
                category={category}
                roles={state[category.id]}
                onRemove={handleRemove}
                tapMode={tapMode}
              />
            ))}
          </div>
        </main>

        <section className="notes" aria-label="Reflections">
          <h2 className="notes__title">Reflections</h2>
          <p className="notes__hint">
            Use the prompts below to reflect on your choices. Your roles and notes
            are saved automatically in this browser and included when you copy,
            download, or print.
          </p>
          <div className="notes__fields">
            {NOTE_FIELDS.map((field) => (
              <RichTextField
                key={`${editorVersion}:${field.id}`}
                field={field}
                value={notes[field.id]}
                onChange={handleNoteChange}
              />
            ))}
          </div>
        </section>
      </div>

      {tapMode && (
        <TapTray
          selected={selected}
          state={state}
          onAdd={handleTapAdd}
          onClear={() => setSelected([])}
          toast={toast}
          onUndo={handleUndo}
        />
      )}

      {/* Print-only view: 4 columns, one per category, vertical role lists. */}
      <div className="print-view" aria-hidden="true">
        <h1 className="print-view__title">Role Profiles</h1>
        <div className="print-view__grid">
          {CATEGORIES.map((category) => (
            <div className="print-view__col" key={category.id}>
              <h2 className="print-view__col-title">{category.title}</h2>
              {(state[category.id] || []).length > 0 ? (
                <ul className="print-view__list">
                  {(state[category.id] || []).map((role) => (
                    <li key={role}>{role}</li>
                  ))}
                </ul>
              ) : (
                <p className="print-view__empty">&mdash;</p>
              )}
            </div>
          ))}
        </div>
        {NOTE_FIELDS.some((f) => notes[f.id] && notes[f.id].replace(/<[^>]+>/g, '').trim()) && (
          <div className="print-view__notes">
            {NOTE_FIELDS.map((f) => {
              const html = notes[f.id]
              if (!html || !html.replace(/<[^>]+>/g, '').trim()) return null
              return (
                <div className="print-view__note" key={f.id}>
                  <h2 className="print-view__note-title">{f.title}</h2>
                  <div
                    className="print-view__note-body"
                    dangerouslySetInnerHTML={{ __html: html }}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>

      <DragOverlay dropAnimation={null}>
        {activeRole ? (
          <span className="chip chip--overlay">
            <span className="chip__label">{activeRole}</span>
          </span>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}
