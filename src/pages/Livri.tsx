import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bookmark,
  CheckSquare,
  ClipboardCopy,
  Copy,
  FileSpreadsheet,
  ListPlus,
  Search,
  Square,
  Trash2,
} from 'lucide-react'
import { useI18n } from '../i18n'
import { isValidCode, normalizeCode, parseCodeBlob } from '../lib/codes'
import {
  buildLivreBookmarklet,
  loadLivriCodes,
  mergeLivriCodes,
  saveLivriCodes,
  type LivriCode,
} from '../lib/livri'
import {
  analyzeRows,
  columnLabel,
  detectCodeColumn,
  previewRows,
  readFileRows,
} from '../lib/import-file'
import { formatDateTime } from '../lib/utils'
import { toast } from '../components/Toast'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  Modal,
  PageHeader,
  SearchField,
  StatCard,
} from '../components/ui'

type DeleteTarget =
  | { type: 'one'; id: string }
  | { type: 'selected' }
  | { type: 'all' }
  | null

async function copyText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    return
  } catch {
    const input = document.createElement('textarea')
    input.value = value
    input.style.position = 'fixed'
    input.style.opacity = '0'
    document.body.appendChild(input)
    input.select()
    const copied = document.execCommand('copy')
    input.remove()
    if (!copied) throw new Error('Clipboard unavailable')
  }
}

export function LivriPage() {
  const { t, lang } = useI18n()
  const [codes, setCodes] = useState<LivriCode[]>(() => loadLivriCodes())
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null)
  const [fileImport, setFileImport] = useState<{
    fileName: string
    rows: string[][]
    column: number
  } | null>(null)
  const [urlCodes, setUrlCodes] = useState<string[] | null>(null)
  const [bookmarkletOpen, setBookmarkletOpen] = useState(false)
  const [parsing, setParsing] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const reload = () => setCodes(loadLivriCodes())
    window.addEventListener('rsp.livri', reload)
    window.addEventListener('storage', reload)
    return () => {
      window.removeEventListener('rsp.livri', reload)
      window.removeEventListener('storage', reload)
    }
  }, [])

  // The suddelivery bookmarklet (and any shared link) opens this page with
  // `?import=CODE1,CODE2`. Show a confirmation instead of adding silently.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const raw = params.get('import')
    if (!raw) return
    params.delete('import')
    const search = params.toString()
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`,
    )
    const parsed = Array.from(
      new Set(parseCodeBlob(raw).filter((code) => isValidCode(code))),
    )
    if (parsed.length) setUrlCodes(parsed)
  }, [])

  const fileAnalysis = useMemo(
    () => (fileImport ? analyzeRows(fileImport.rows, fileImport.column) : null),
    [fileImport],
  )
  const fileColumns = useMemo(
    () =>
      fileImport
        ? Math.min(12, fileImport.rows.reduce((max, row) => Math.max(max, row.length), 0))
        : 0,
    [fileImport],
  )
  const bookmarklet = useMemo(() => {
    const base = import.meta.env.BASE_URL || '/'
    return buildLivreBookmarklet(new URL('livri', `${window.location.origin}${base}`).toString())
  }, [])

  const needle = normalizeCode(query)
  const visible = useMemo(
    () => codes.filter((item) => !needle || item.code.includes(needle)),
    [codes, needle],
  )
  const selectedVisible = visible.filter((item) => selected.has(item.id))
  const allVisibleSelected = visible.length > 0 && selectedVisible.length === visible.length

  const applyIncoming = (incoming: readonly string[], clearInput = false): number => {
    const result = mergeLivriCodes(codes, incoming)
    if (!result.added) {
      toast(t('livri.nothingAdded', { duplicates: result.duplicates, invalid: result.invalid }), 'warning')
      return 0
    }
    try {
      saveLivriCodes(result.next)
      setCodes(result.next)
      if (clearInput) setInput('')
      toast(
        t('livri.added', {
          added: result.added,
          duplicates: result.duplicates,
          invalid: result.invalid,
        }),
        'success',
      )
      return result.added
    } catch {
      toast(t('livri.saveFailed'), 'error')
      return 0
    }
  }

  const addCodes = () => {
    const parsed = parseCodeBlob(input)
    if (!parsed.length) return
    applyIncoming(parsed, true)
  }

  const pickFile = () => fileRef.current?.click()

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setParsing(true)
    try {
      const parsed = await readFileRows(file)
      if (!parsed.rows.length) {
        toast(t('livri.fileEmpty'), 'warning')
        return
      }
      setFileImport({
        fileName: parsed.fileName,
        rows: parsed.rows,
        column: detectCodeColumn(parsed.rows),
      })
    } catch {
      toast(t('livri.fileFailed'), 'error')
    } finally {
      setParsing(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const confirmFileImport = () => {
    if (!fileImport || !fileAnalysis) return
    if (applyIncoming(fileAnalysis.codes)) setFileImport(null)
  }

  const confirmUrlImport = () => {
    if (!urlCodes) return
    applyIncoming(urlCodes)
    setUrlCodes(null)
  }

  const copyBookmarklet = async () => {
    try {
      await copyText(bookmarklet)
      toast(t('livri.bookmarkletCopied'), 'success')
    } catch {
      toast(t('livri.copyFailed'), 'error')
    }
  }

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleVisible = () => {
    setSelected((current) => {
      const next = new Set(current)
      if (allVisibleSelected) visible.forEach((item) => next.delete(item.id))
      else visible.forEach((item) => next.add(item.id))
      return next
    })
  }

  const copyCodes = async (items: LivriCode[]) => {
    if (!items.length) return
    try {
      await copyText(items.map((item) => item.code).join('\n'))
      toast(t('livri.copied', { count: items.length }), 'success')
    } catch {
      toast(t('livri.copyFailed'), 'error')
    }
  }

  const confirmDelete = () => {
    if (!deleteTarget) return
    const next = codes.filter((item) => {
      if (deleteTarget.type === 'one') return item.id !== deleteTarget.id
      if (deleteTarget.type === 'selected') return !selected.has(item.id)
      return false
    })
    try {
      saveLivriCodes(next)
      setCodes(next)
      setSelected(new Set())
      setDeleteTarget(null)
      toast(t('livri.deleted', { count: codes.length - next.length }), 'success')
    } catch {
      toast(t('livri.saveFailed'), 'error')
    }
  }

  const deleteMessage = (() => {
    if (deleteTarget?.type === 'all') return t('livri.confirmAll')
    if (deleteTarget?.type === 'selected') return t('livri.confirmSelected', { count: selected.size })
    const code = codes.find((item) => item.id === deleteTarget?.id)?.code ?? ''
    return t('livri.confirmOne', { code })
  })()

  return (
    <div className="page demande-page">
      <PageHeader title={t('livri.title')} subtitle={t('livri.subtitle')} />

      <section className="card demande-add-card">
        <div className="demande-card-title">
          <span className="demande-icon"><ListPlus size={19} /></span>
          <div>
            <h2>{t('livri.addTitle')}</h2>
            <p>{t('livri.addHint')}</p>
          </div>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.csv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={(event) => void onFile(event.target.files?.[0])}
        />
        <textarea
          className="input demande-input mono"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={t('livri.placeholder')}
          rows={4}
          spellCheck={false}
        />
        <div className="demande-add-actions">
          <small>{t('livri.localNote')}</small>
          <div className="demande-add-buttons">
            <button type="button" className="btn btn-secondary btn-sm" onClick={pickFile} disabled={parsing}>
              <FileSpreadsheet size={15} />
              {t('livri.importFile')}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBookmarkletOpen(true)}>
              <Bookmark size={15} />
              {t('livri.bookmarklet')}
            </button>
            <button type="button" className="btn btn-primary" onClick={addCodes} disabled={!input.trim()}>
              <ListPlus size={16} />
              {t('livri.add')}
            </button>
          </div>
        </div>
      </section>

      <div className="stats-grid demande-stats">
        <StatCard
          icon={ClipboardCopy}
          label={t('livri.total')}
          value={codes.length}
          tone="accent"
        />
        <StatCard
          icon={CheckSquare}
          label={t('livri.selected')}
          value={selected.size}
          tone="info"
        />
      </div>

      <div className="demande-toolbar">
        <SearchField value={query} onChange={setQuery} placeholder={t('livri.search')} />
        <div className="demande-toolbar-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={toggleVisible} disabled={!visible.length}>
            {allVisibleSelected ? <Square size={15} /> : <CheckSquare size={15} />}
            {allVisibleSelected ? t('livri.selectNone') : t('livri.selectVisible')}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void copyCodes(selectedVisible)}
            disabled={!selectedVisible.length}
          >
            <Copy size={15} /> {t('livri.copySelected')}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyCodes(codes)} disabled={!codes.length}>
            <ClipboardCopy size={15} /> {t('livri.copyAll')}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => setDeleteTarget({ type: 'selected' })}
            disabled={!selected.size}
          >
            <Trash2 size={15} /> {t('livri.deleteSelected')}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => setDeleteTarget({ type: 'all' })}
            disabled={!codes.length}
          >
            <Trash2 size={15} /> {t('livri.clearAll')}
          </button>
        </div>
      </div>

      {visible.length ? (
        <div className="demande-code-list">
          {visible.map((item) => (
            <article className="card demande-code-row" key={item.id}>
              <label className="demande-code-select">
                <input
                  type="checkbox"
                  checked={selected.has(item.id)}
                  onChange={() => toggleSelected(item.id)}
                  aria-label={t('livri.selectCode', { code: item.code })}
                />
                <span />
              </label>
              <div className="demande-code-text">
                <strong className="mono">{item.code}</strong>
                <small>{formatDateTime(item.addedAt, lang)}</small>
              </div>
              <Badge tone="muted">{t('livri.badge')}</Badge>
              <div className="demande-code-actions">
                <button type="button" className="icon-btn" onClick={() => void copyCodes([item])} title={t('livri.copyOne')}>
                  <Copy size={16} />
                </button>
                <button type="button" className="icon-btn is-danger" onClick={() => setDeleteTarget({ type: 'one', id: item.id })} title={t('common.delete')}>
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={Search}
          title={needle ? t('livri.noMatch') : t('livri.empty')}
          text={needle ? t('livri.noMatchText') : t('livri.emptyText')}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('livri.deleteTitle')}
        message={deleteMessage}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        danger
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />

      <Modal
        open={fileImport !== null}
        title={t('livri.fileTitle')}
        subtitle={fileImport?.fileName}
        icon={<FileSpreadsheet size={20} />}
        size="lg"
        onClose={() => setFileImport(null)}
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setFileImport(null)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={confirmFileImport}
              disabled={!fileAnalysis?.codes.length}
            >
              <ListPlus size={16} />
              {t('livri.importAdd', { count: fileAnalysis?.codes.length ?? 0 })}
            </button>
          </>
        )}
      >
        {fileImport && fileAnalysis ? (
          <div className="import-body">
            <div className="field">
              <label className="field-label" htmlFor="livri-import-column">
                {t('livri.fileColumn')}
              </label>
              <select
                id="livri-import-column"
                className="input"
                value={fileImport.column}
                onChange={(event) =>
                  setFileImport((current) =>
                    current ? { ...current, column: Number(event.target.value) } : current,
                  )
                }
              >
                {Array.from({ length: fileColumns }).map((_, index) => (
                  <option key={index} value={index}>
                    {index + 1} — {columnLabel(fileImport.rows, index)}
                  </option>
                ))}
              </select>
            </div>

            <div className="import-counts">
              <div className="import-count good">
                <span>{t('import.found')}</span>
                <strong>{fileAnalysis.codes.length}</strong>
              </div>
              <div className="import-count warn">
                <span>{t('import.duplicates')}</span>
                <strong>{fileAnalysis.duplicates}</strong>
              </div>
              <div className="import-count danger">
                <span>{t('import.rejected')}</span>
                <strong>{fileAnalysis.rejected}</strong>
              </div>
              <div className="import-count muted">
                <span>{t('import.rows')}</span>
                <strong>{fileAnalysis.totalRows}</strong>
              </div>
            </div>

            <div className="preview-table-wrap">
              <table className="mini-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t('livri.fileColumn')}</th>
                    <th>{t('import.detected')}</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows(fileImport.rows, fileImport.column, 6).map((row, index) => (
                    <tr key={index}>
                      <td className="muted">{index + 1}</td>
                      <td className="mono">{row[fileImport.column] || '—'}</td>
                      <td className="mono">{fileAnalysis.codes[index] || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="livri-import-note">{t('livri.fileNote')}</p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={urlCodes !== null}
        title={t('livri.urlTitle')}
        icon={<Bookmark size={20} />}
        onClose={() => setUrlCodes(null)}
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setUrlCodes(null)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={confirmUrlImport}
              disabled={!urlCodes?.length}
            >
              <ListPlus size={16} />
              {t('livri.importAdd', { count: urlCodes?.length ?? 0 })}
            </button>
          </>
        )}
      >
        <p className="livri-import-note">{t('livri.urlHint')}</p>
        <div className="livri-import-list mono">
          {(urlCodes ?? []).slice(0, 100).join('\n')}
          {(urlCodes?.length ?? 0) > 100
            ? `\n${t('livri.previewMore', { count: (urlCodes?.length ?? 0) - 100 })}`
            : ''}
        </div>
      </Modal>

      <Modal
        open={bookmarkletOpen}
        title={t('livri.bookmarkletTitle')}
        icon={<Bookmark size={20} />}
        size="lg"
        onClose={() => setBookmarkletOpen(false)}
        footer={(
          <button type="button" className="btn btn-primary" onClick={() => void copyBookmarklet()}>
            <Copy size={16} />
            {t('livri.bookmarkletCopy')}
          </button>
        )}
      >
        <ol className="livri-steps">
          <li>{t('livri.bookmarkletStep1')}</li>
          <li>{t('livri.bookmarkletStep2')}</li>
          <li>{t('livri.bookmarkletStep3')}</li>
        </ol>
        <textarea
          className="input textarea mono livri-bookmarklet"
          value={bookmarklet}
          readOnly
          rows={5}
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
        />
        <p className="livri-import-note">{t('livri.bookmarkletNote')}</p>
      </Modal>
    </div>
  )
}
