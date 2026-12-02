import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BookOpen, Check, ChevronLeft, ChevronRight, CircleHelp, Download, FileText, LoaderCircle, RefreshCw, Sparkles, Upload, X } from 'lucide-react'

const sections = [
  ['executive_summary', 'Executive Summary'], ['business_objectives', 'Business Objectives'],
  ['scope', 'Scope'], ['out_of_scope', 'Out of Scope'], ['stakeholders', 'Stakeholders'],
  ['functional_requirements', 'Functional Requirements'], ['non_functional_requirements', 'Non-Functional Requirements'],
  ['business_rules', 'Business Rules'], ['assumptions', 'Assumptions'], ['dependencies', 'Dependencies'],
  ['risks', 'Risks'], ['open_questions', 'Open Questions'], ['acceptance_criteria', 'Acceptance Criteria'],
]

function Analysis({ documents, onBack }) {
  const usable = useMemo(() => documents.filter((doc) => doc.extracted_text?.trim() && ['complete', 'warning'].includes(doc.status)), [documents])
  const [clientName, setClientName] = useState('')
  const [jurisdiction, setJurisdiction] = useState('')
  const [preview, setPreview] = useState(null)
  const [selectedReferenceIds, setSelectedReferenceIds] = useState([])
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [templateFile, setTemplateFile] = useState(null)
  const [templateInputKey, setTemplateInputKey] = useState(0)
  const [exportFormats, setExportFormats] = useState({ docx: true, pdf: false })
  const [exporting, setExporting] = useState('')
  const [exportError, setExportError] = useState('')
  const templateInput = useRef(null)

  useEffect(() => {
    fetch('/api/brd/formats').then((response) => response.ok ? response.json() : null).then((formats) => { if (formats) setExportFormats(formats) }).catch(() => {})
  }, [])

  const requestContext = useMemo(() => ({ documents: usable, client_name: clientName.trim(), jurisdiction: jurisdiction.trim() }), [usable, clientName, jurisdiction])
  const contextKey = JSON.stringify(requestContext)
  useEffect(() => {
    setPreview(null); setSelectedReferenceIds([]); setResult(null); setError('')
  }, [contextKey])

  const previewSources = async () => {
    setPreviewing(true); setError(''); setResult(null); setPreview(null)
    try {
      const response = await fetch('/api/analysis/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestContext) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.detail || `Source preview returned ${response.status}`)
      setPreview(data)
      setSelectedReferenceIds(data.sources.filter((source) => source.source_type === 'knowledge_base').map((source) => source.id))
    } catch (err) {
      setError(err.message || 'Could not preview the matching references. Check that the backend and knowledge base are available.')
    } finally { setPreviewing(false) }
  }

  const toggleReference = (id) => setSelectedReferenceIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])

  const generateDraft = async () => {
    if (!preview) return
    setGenerating(true); setError(''); setResult(null)
    try {
      const response = await fetch('/api/analysis', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...requestContext, preview_token: preview.preview_token, selected_reference_ids: selectedReferenceIds }),
      })
      const data = await response.json()
      if (!response.ok) {
        if (response.status === 409) { setPreview(null); setSelectedReferenceIds([]) }
        throw new Error(data.detail || `BRD generation returned ${response.status}`)
      }
      setResult(data)
    } catch (err) {
      setError(err.message || 'Could not generate the BRD draft. Check the Gemini connection and try again.')
    } finally { setGenerating(false) }
  }

  const exportFinal = async (fileFormat) => {
    if (!result?.analysis || exporting) return
    setExporting(fileFormat); setExportError('')
    try {
      const form = new FormData()
      form.append('analysis_json', JSON.stringify(result.analysis))
      form.append('file_format', fileFormat)
      if (templateFile) form.append('template', templateFile)
      const response = await fetch('/api/brd/export', { method: 'POST', body: form })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.detail || `Export returned ${response.status}`)
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `Business_Requirements_Document.${fileFormat}`
      document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      setExportError(err.message || 'Could not export the BRD. Try again or download Word format.')
    } finally { setExporting('') }
  }

  const sourceById = Object.fromEntries((result?.sources || []).map((source) => [source.id, source]))
  const uploadedPreview = preview?.sources.filter((source) => source.source_type === 'uploaded_document') || []
  const referencePreview = preview?.sources.filter((source) => source.source_type === 'knowledge_base') || []

  return <div className="analysis-page">
    <div className="eyebrow"><span>STEP 03</span><i/> PREVIEW AND DRAFT</div>
    <h1>Review the evidence<br/>before drafting.</h1>
    <p className="intro">Preview the extracted requirements and matching reference passages first. Choose which knowledge-base passages Gemini may use, then move on to the draft.</p>

    <div className="kb-info"><BookOpen size={16}/><span><b>Source preview before AI</b> The preview is generated from your approved upload text and the current client/jurisdiction-matched knowledge base. The draft uses the same previewed passages; if they change, the app asks you to refresh.</span></div>

    <div className="kb-card analysis-context">
      <div className="section-heading"><div><span className="section-index">A</span><h2>Analysis context</h2></div><span className="count">{usable.length} approved document{usable.length === 1 ? '' : 's'}</span></div>
      <div className="kb-fields"><label>CLIENT NAME <input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Optional — matches client-specific references"/></label><label>JURISDICTION <input value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)} placeholder="Optional — e.g. India, Maharashtra"/></label></div>
      <div className="analysis-doc-list">{usable.map((doc, index) => <div key={`${doc.filename}-${index}`}><FileText size={14}/><span>{doc.filename}</span>{doc.status === 'warning' && <em><AlertTriangle size={12}/> Verify OCR</em>}{doc.status === 'complete' && <em className="verified-label"><Check size={12}/> BA approved</em>}</div>)}{!usable.length && <div className="analysis-empty">Return to Upload Documents, extract text, and approve it to continue.</div>}</div>
      <div className="template-upload"><div><b>BRD formatting template <span>OPTIONAL</span></b><small>Upload a DOCX template. Its formatting is reused; its existing body text is removed. It is not sent to Gemini.</small></div><input key={templateInputKey} ref={templateInput} hidden type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setTemplateFile(e.target.files?.[0] || null)}/>{templateFile ? <div className="template-selected"><FileText size={14}/><span>{templateFile.name}</span><button className="icon-button" aria-label="Remove BRD template" onClick={() => { setTemplateFile(null); setTemplateInputKey((key) => key + 1) }}><X size={15}/></button></div> : <button className="secondary-button" onClick={() => templateInput.current?.click()}><Upload size={14}/> Upload DOCX template</button>}</div>
      <div className="wizard-footer"><button className="secondary-button" onClick={onBack}><ChevronLeft size={14}/> Back: Knowledge Base</button><button className="primary-button" disabled={previewing || !usable.length} onClick={previewSources}>{previewing ? <><LoaderCircle size={15} className="spin"/> Finding sources…</> : preview ? <><RefreshCw size={14}/> Refresh source preview</> : <>Preview sources <ChevronRight size={15}/></>}</button></div>
    </div>

    {error && <div className="kb-error"><AlertTriangle size={15}/><span>{error}</span></div>}

    {preview && <div className="source-preview-block">
      <div className="analysis-result-head"><div><div className="eyebrow"><span>PREVIEW</span><i/> BEFORE DRAFT</div><h2>Information to be used</h2></div><span className="draft-badge">{preview.uploaded_source_count} UPLOADS · {preview.knowledge_source_count} REFERENCES</span></div>
      <p className="preview-instructions">Uploaded documents are included in the draft. Select the reference passages you want the analyst to use.</p>
      {uploadedPreview.length > 0 && <div className="preview-group"><h3>Approved requirement documents</h3>{uploadedPreview.map((source) => <article className="analysis-source preview-source" key={source.id}><div className="analysis-source-top"><span className="source-id">{source.id}</span><b>{source.filename}</b>{source.page && <span>Page {source.page}</span>}<span>Uploaded requirement</span>{source.review_required && <em><AlertTriangle size={12}/> OCR review</em>}</div><div className="preview-excerpt">{source.excerpt}</div></article>)}</div>}
      <div className="preview-group"><h3>Matching knowledge-base references</h3>{referencePreview.length ? referencePreview.map((source) => {
        const included = selectedReferenceIds.includes(source.id)
        return <article className={`analysis-source preview-source ${included ? '' : 'excluded'}`} key={source.id}>
          <div className="analysis-source-top"><span className="source-id">{source.id}</span><b>{source.filename}</b>{source.page && <span>Page {source.page}</span>}<span>{source.document_type || 'Reference'}{source.scope === 'client' ? ` · ${source.client_name}` : ' · Shared'}</span>{source.jurisdiction && <span>{source.jurisdiction}</span>}</div>
          <div className="preview-excerpt">{source.excerpt}</div>
          <label className="include-reference"><input type="checkbox" checked={included} onChange={() => toggleReference(source.id)}/><span>{included ? 'Include this passage in the BRD draft' : 'Excluded from the BRD draft'}</span></label>
        </article>
      }) : <div className="analysis-empty">No matching references were found for this client and jurisdiction. You can still continue using the approved uploads.</div>}</div>
      <div className="wizard-footer preview-next"><span>{selectedReferenceIds.length} of {referencePreview.length} knowledge-base passages selected.</span><button className="primary-button" disabled={generating} onClick={generateDraft}>{generating ? <><LoaderCircle size={15} className="spin"/> Generating draft…</> : <>Next: Generate draft BRD <ChevronRight size={15}/></>}</button></div>
    </div>}

    {result && <>
      {result.citation_warnings?.length > 0 && <div className="analysis-warning"><AlertTriangle size={15}/><span>{result.citation_warnings.join(' ')}</span></div>}
      <div className="analysis-result-head"><div><div className="eyebrow"><span>REVIEW</span><i/> GEMINI · {result.model}</div><h2>Draft BRD content</h2></div><span className="draft-badge">DRAFT · BA REVIEW REQUIRED</span></div>
      <div className="final-export-card"><div><div className="eyebrow"><span>FINAL DOCUMENT</span><i/> CLEAN EXPORT</div><h2>Download the BRD</h2><p>The file contains BRD sections and requirement text only. Source excerpts, citations, evidence labels, and AI commentary are left out.</p></div><div className="export-buttons"><button className="primary-button" disabled={Boolean(exporting)} onClick={() => exportFinal('docx')}>{exporting === 'docx' ? <LoaderCircle size={15} className="spin"/> : <Download size={15}/>} Download Word</button>{exportFormats.pdf && <button className="secondary-button export-pdf" disabled={Boolean(exporting)} onClick={() => exportFinal('pdf')}>{exporting === 'pdf' ? <LoaderCircle size={15} className="spin"/> : <Download size={15}/>} Download PDF</button>}</div>{!exportFormats.pdf && <div className="export-note">PDF export is unavailable until LibreOffice is installed on the backend computer. Word export is ready.</div>}{exportError && <div className="kb-error export-error"><AlertTriangle size={14}/>{exportError}</div>}</div>
      <div className="analysis-sections">{sections.map(([key, title]) => <section className="analysis-section" key={key}><h3>{title}</h3>{result.analysis[key]?.length ? <ul>{result.analysis[key].map((point, index) => <li key={`${key}-${index}`}><p>{point.text}</p><div className="evidence-row"><span className={`evidence-badge ${point.evidence_status}`}>{point.evidence_status === 'source_supported' ? 'SOURCE-SUPPORTED' : 'AI SUGGESTION'}</span>{point.citation_ids.map((id) => <a className="citation-link" key={id} href={`#source-${id}`}>{id}: {sourceById[id]?.filename || 'Source'}</a>)}</div></li>)}</ul> : <div className="analysis-empty">No item identified.</div>}</section>)}</div>
      <div className="analysis-sources"><div className="section-heading"><div><span className="section-index"><BookOpen size={13}/></span><h2>Sources used in this draft</h2></div><span className="count">{result.sources.length}</span></div>
        {result.sources.map((source) => <article className="analysis-source" id={`source-${source.id}`} key={source.id}><div className="analysis-source-top"><span className="source-id">{source.id}</span><b>{source.filename}</b>{source.page && <span>Page {source.page}</span>}{source.document_type && <span>{source.document_type}</span>}{source.scope && <span>{source.scope}{source.client_name ? ` · ${source.client_name}` : ''}</span>}{source.jurisdiction && <span>{source.jurisdiction}</span>}{source.review_required && <em><AlertTriangle size={12}/> OCR review</em>}</div><p>{source.excerpt}</p></article>)}
      </div>
      <div className="privacy-note"><div className="privacy-icon"><Sparkles size={16}/></div><div><b>Draft requires BA validation</b><span>Confirm OCR, jurisdiction, client references, and every suggested statement. This POC does not certify regulatory classification.</span></div></div>
    </>}
  </div>
}

export default Analysis
