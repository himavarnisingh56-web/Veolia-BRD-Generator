import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, BookOpen, Check, ChevronRight, FileText, LoaderCircle, Plus, Search, Trash2, Upload, X } from 'lucide-react'

const allowed = '.pdf,.docx,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.heic,.heif'

function formatDate(value) {
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function KnowledgeBase({ onNext }) {
  const input = useRef(null)
  const [files, setFiles] = useState([])
  const [results, setResults] = useState([])
  const [documents, setDocuments] = useState([])
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('shared')
  const [clientName, setClientName] = useState('')
  const [jurisdiction, setJurisdiction] = useState('')
  const [documentType, setDocumentType] = useState('Other')
  const [searchClient, setSearchClient] = useState('')
  const [searchJurisdiction, setSearchJurisdiction] = useState('')
  const [hits, setHits] = useState([])
  const [hasSearched, setHasSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [searching, setSearching] = useState(false)
  const [deleting, setDeleting] = useState('')
  const [error, setError] = useState('')

  const loadDocuments = async () => {
    try {
      const response = await fetch('/api/knowledge-base/documents')
      if (!response.ok) throw new Error('Could not load the knowledge base.')
      setDocuments(await response.json())
      setError('')
    } catch {
      setError('Could not connect to the knowledge-base service. Start the FastAPI backend and refresh.')
    }
  }
  useEffect(() => { loadDocuments() }, [])

  const addFiles = (incoming) => {
    const next = Array.from(incoming || [])
    setFiles((current) => [...current, ...next.filter((file) => !current.some((item) => item.name === file.name && item.size === file.size))])
    setResults([])
    setError('')
  }

  const ingest = async () => {
    if (!files.length || loading) return
    setLoading(true); setResults([]); setError('')
    try {
      const form = new FormData()
      files.forEach((file) => form.append('files', file))
      form.append('scope', scope)
      form.append('client_name', scope === 'client' ? clientName.trim() : '')
      form.append('jurisdiction', jurisdiction.trim())
      form.append('document_type', documentType)
      const response = await fetch('/api/knowledge-base/documents', { method: 'POST', body: form })
      if (!response.ok) throw new Error('The server could not process these reference documents.')
      const outcome = await response.json()
      setResults(outcome)
      if (outcome.every((item) => item.status !== 'error')) setFiles([])
      await loadDocuments()
    } catch (cause) {
      setError(cause.message || 'Could not add these documents. Check that the backend is running.')
    } finally { setLoading(false) }
  }

  const search = async (event) => {
    event.preventDefault()
    if (query.trim().length < 2 || searching) return
    setSearching(true); setError(''); setHasSearched(true)
    try {
      const response = await fetch('/api/knowledge-base/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: query.trim(), limit: 6, client_name: searchClient.trim(), jurisdiction: searchJurisdiction.trim() }) })
      if (!response.ok) throw new Error('Search could not be completed.')
      setHits(await response.json())
    } catch (cause) { setError(cause.message || 'Could not search the knowledge base.') }
    finally { setSearching(false) }
  }

  const remove = async (document) => {
    if (deleting) return
    setDeleting(document.document_id); setError('')
    try {
      const response = await fetch(`/api/knowledge-base/documents/${document.document_id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error('Could not remove this reference document.')
      setDocuments((current) => current.filter((item) => item.document_id !== document.document_id))
      setHits([])
    } catch (cause) { setError(cause.message || 'Could not remove this document.') }
    finally { setDeleting('') }
  }

  return <div className="kb-page">
    <div className="eyebrow"><span>STEP 02</span><i/> REFERENCE MATERIAL</div>
    <h1>Build your knowledge base.</h1>
    <p className="intro">Add shared Veolia references, jurisdiction rules, or client-provided guidance and BRDs. Search results keep the source name and page with each passage.</p>

    <div className="kb-info"><BookOpen size={17}/><span><b>Client-aware references</b> Shared Veolia material can serve any client; client documents appear in search only for the matching client. Add a jurisdiction to filter rules and guidance. Low-confidence images use Gemini Vision only when configured. This local POC has no user login or production access controls.</span></div>

    <div className="kb-card">
      <div className="section-heading"><div><span className="section-index">B</span><h2>Add reference documents</h2></div><button className="text-action" onClick={() => input.current?.click()}><Plus size={15}/> Choose files</button></div>
      <div className="kb-fields">
        <label>Who can use this reference<select value={scope} onChange={(event) => setScope(event.target.value)}><option value="shared">Shared Veolia reference</option><option value="client">Client-specific material</option></select></label>
        {scope === 'client' && <label>Client / organization<input value={clientName} onChange={(event) => setClientName(event.target.value)} placeholder="Enter client name" required/></label>}
        <label>Jurisdiction, if applicable<input value={jurisdiction} onChange={(event) => setJurisdiction(event.target.value)} placeholder="Country, state / province, or region"/></label>
        <label>Reference type<select value={documentType} onChange={(event) => setDocumentType(event.target.value)}><option>Other</option><option>Veolia process</option><option>Government rule</option><option>Previous approved BRD</option><option>Client guidance</option><option>Technical reference</option></select></label>
      </div>
      <div className="kb-scope-help">Use client-specific material for customer preferences, site procedures, and approved prior BRDs. Use jurisdiction tags for applicable government rules.</div>
      <input ref={input} hidden type="file" multiple accept={allowed} onChange={(event) => { addFiles(event.target.files); event.target.value = '' }}/>
      <div className="kb-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files) }}>
        <div className="upload-icon"><Upload size={20}/></div><div><b>Drop reference files here</b><span>PDF, DOCX, scanned files, PNG, JPG or HEIC · up to 25 MB each</span></div>
        <button className="secondary-button" onClick={() => input.current?.click()}>Browse files</button>
      </div>
      {files.length > 0 && <>
        <div className="kb-pending">{files.map((file, index) => <div className="kb-pending-row" key={`${file.name}-${file.size}-${index}`}><FileText size={15}/><span>{file.name}</span><button className="icon-button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><X size={15}/></button></div>)}</div>
        <div className="action-row"><span className="extract-note">Documents are split into source-linked text chunks.</span><button className="primary-button" disabled={loading || (scope === 'client' && !clientName.trim())} onClick={ingest}>{loading ? <><LoaderCircle size={16} className="spin"/> Adding…</> : <>Add to knowledge base <Plus size={15}/></>}</button></div>
      </>}
      {results.length > 0 && <div className="kb-results">{results.map((result, index) => <div className={`kb-result ${result.status}`} key={`${result.filename}-${index}`}>{result.status === 'added' ? <Check size={15}/> : result.status === 'duplicate' ? <BookOpen size={15}/> : <AlertTriangle size={15}/>}<span><b>{result.filename}</b> {result.message || (result.status === 'added' ? `added as ${result.chunks} searchable chunks${result.pages ? ` across ${result.pages} pages` : ''}.` : '')}</span></div>)}</div>}
    </div>

    <div className="kb-card search-card">
      <div className="section-heading"><div><span className="section-index">C</span><h2>Search reference material</h2></div><span className="count">{documents.length} {documents.length === 1 ? 'DOCUMENT' : 'DOCUMENTS'}</span></div>
      <div className="kb-search-context"><label>Client / organization<input value={searchClient} onChange={(event) => setSearchClient(event.target.value)} placeholder="Blank searches shared references only"/></label><label>Jurisdiction<input value={searchJurisdiction} onChange={(event) => setSearchJurisdiction(event.target.value)} placeholder="e.g. India - Maharashtra"/></label></div>
      <div className="kb-scope-help">Search includes shared references and, when selected, material tagged to this client and jurisdiction.</div>
      <form className="kb-search" onSubmit={search}><Search size={17}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try “sampling chain of custody” or “classification evidence”" aria-label="Search reference documents"/><button className="primary-button" type="submit" disabled={searching || query.trim().length < 2}>{searching ? <LoaderCircle size={15} className="spin"/> : 'Search'}</button></form>
      {hits.length > 0 && <div className="search-hits">{hits.map((hit, index) => <article className="search-hit" key={`${hit.source_document}-${hit.source_page}-${index}`}><div className="hit-meta"><FileText size={14}/><b>{hit.source_document}</b><span>{hit.source_page ? `Page ${hit.source_page}` : 'Page not available'}</span><i>{Math.round(hit.score * 100)}% match</i></div><div className="hit-tags"><span>{hit.scope === 'shared' ? 'Shared' : hit.client_name}</span>{hit.jurisdiction && <span>{hit.jurisdiction}</span>}<span>{hit.document_type}</span></div><p>{hit.text}</p></article>)}</div>}
      {hasSearched && hits.length === 0 && !searching && documents.length > 0 && <div className="kb-empty-inline">No passages found. Try a different phrase.</div>}
      {documents.length === 0 && <div className="kb-empty-inline">Add reference files to search them here.</div>}
    </div>

    <div className="kb-card">
      <div className="section-heading"><div><span className="section-index">D</span><h2>Stored references</h2><span className="count">{documents.length}</span></div><button className="text-action" onClick={loadDocuments}>Refresh</button></div>
      {documents.length > 0 ? <div className="kb-doc-list">{documents.map((document) => <div className="kb-doc-row" key={document.document_id}><div className="file-icon"><FileText size={17}/></div><div className="file-info"><div className="file-name">{document.filename}</div><div className="file-meta">{document.chunks} chunks{document.pages ? ` · ${document.pages} pages` : ''} · {document.scope === 'shared' ? 'Shared' : document.client_name}{document.jurisdiction ? ` · ${document.jurisdiction}` : ''} · {document.document_type} · added {formatDate(document.added_at)}</div></div><button className="icon-button delete-doc" aria-label={`Remove ${document.filename}`} disabled={Boolean(deleting)} onClick={() => remove(document)}>{deleting === document.document_id ? <LoaderCircle size={16} className="spin"/> : <Trash2 size={16}/>}</button></div>)}</div> : <div className="kb-empty-inline">No reference documents stored yet.</div>}
    </div>
    {error && <div className="kb-error"><AlertTriangle size={16}/>{error}</div>}
    <div className="scope-strip"><span>KNOWLEDGE SCOPE</span><b>Assessment &amp; sampling</b><i/><b>Hazard &amp; classification</b><i/><b>Manifests &amp; routes</b></div>
    <div className="wizard-footer"><span>{documents.length ? `${documents.length} stored reference${documents.length === 1 ? '' : 's'} available for matching.` : 'You can continue with no references and add them later.'}</span><button className="primary-button" disabled={loading || files.length > 0} onClick={onNext}>Next: Preview sources <ChevronRight size={16}/></button></div>
  </div>
}
