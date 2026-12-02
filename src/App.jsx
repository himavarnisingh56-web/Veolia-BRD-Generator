import { useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronRight, CircleHelp, FileText, FlaskConical, FolderOpen, Leaf, LoaderCircle, Plus, ScanText, Upload, X } from 'lucide-react'
import KnowledgeBase from './KnowledgeBase.jsx'
import Analysis from './Analysis.jsx'

const accepted = '.pdf,.docx,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.heic,.heif'

function App() {
  const inputRef = useRef(null)
  const [files, setFiles] = useState([])
  const [results, setResults] = useState([])
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [open, setOpen] = useState(null)
  const [section, setSection] = useState('upload')

  const addFiles = (incoming) => {
    const next = Array.from(incoming || [])
    if (!next.length) return
    setFiles((old) => [...old, ...next.filter((file) => !old.some((item) => item.name === file.name && item.size === file.size))])
    setResults([])
  }
  const removeFile = (name, size) => setFiles((old) => old.filter((f) => f.name !== name || f.size !== size))
  const extract = async () => {
    if (!files.length || busy) return
    setBusy(true); setResults([])
    try {
      const body = new FormData()
      files.forEach((file) => body.append('files', file))
      const response = await fetch('/api/documents/extract', { method: 'POST', body })
      if (!response.ok) throw new Error(`Server returned ${response.status}`)
      setResults(await response.json())
    } catch (error) {
      setResults(files.map((file) => ({ filename: file.name, status: 'error', message: 'Could not connect to the extraction service. Start the FastAPI backend and try again.' })))
    } finally { setBusy(false) }
  }
  const statusIcon = (status) => status === 'complete' ? <Check size={16} /> : status === 'warning' ? <AlertTriangle size={16} /> : <X size={16} />
  const canContinueFromUpload = files.length > 0 && results.length === files.length && results.every((result) => result.extracted_text?.trim() && result.verified)

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Leaf size={20} strokeWidth={2.4} /></div><span>veolia</span><span className="brand-divider"/><span className="brand-product">BRD studio</span></div>
      <div className="side-label">WORKSPACE</div>
      <nav><button className={`nav-item ${section === 'upload' ? 'active' : ''}`} onClick={() => setSection('upload')}><span className="nav-number">01</span><span>Upload documents</span>{section === 'upload' && <ChevronRight size={16}/>}</button><button className={`nav-item ${section === 'knowledge' ? 'active' : ''}`} onClick={() => setSection('knowledge')}><span className="nav-number">02</span><span>Knowledge base</span>{section === 'knowledge' && <ChevronRight size={16}/>}</button><button className={`nav-item ${section === 'analysis' ? 'active' : ''}`} onClick={() => setSection('analysis')}><span className="nav-number">03</span><span>Generate BRD</span>{section === 'analysis' && <ChevronRight size={16}/>}</button></nav>
      <div className="sidebar-bottom"><div className="scope-icon"><FlaskConical size={16}/></div><div><div className="scope-eyebrow">POC SCOPE</div><div className="scope-title">Assessment, Sampling<br/>&amp; Classification</div></div></div>
      <div className="sidebar-foot">VEOLIA · BUSINESS ANALYSIS</div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="crumb">Workspace <ChevronRight size={14}/> <b>{section === 'upload' ? 'Upload documents' : section === 'knowledge' ? 'Knowledge base' : 'Generate BRD'}</b></div><div className="top-tag"><span/> POC IN PROGRESS</div></header>
      <section className="content">
        {section === 'knowledge' ? <KnowledgeBase onNext={() => setSection('analysis')}/> : section === 'analysis' ? <Analysis documents={results.filter((result) => result.extracted_text).map((result) => ({ filename: result.filename, extracted_text: result.extracted_text, status: result.verified ? 'complete' : result.status }))} onBack={() => setSection('knowledge')}/> : <>
        <div className="eyebrow"><span>STEP 01</span><i/> SOURCE MATERIAL</div>
        <h1>Bring your documents<br/>into the conversation.</h1>
        <p className="intro">Upload requirements, field notes, or existing documentation. We’ll extract the text so you can review it before analysis.</p>

        <div className={`dropzone ${dragging ? 'dragging' : ''}`} onDragOver={(e) => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files) }}>
          <input ref={inputRef} type="file" multiple accept={accepted} hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          <div className="upload-icon"><Upload size={22}/></div>
          <div className="drop-title">Drop your files here, or <button className="link-button" onClick={() => inputRef.current?.click()}>browse</button></div>
          <div className="drop-subtitle">PDF, DOCX, scanned documents, images &amp; handwritten notes</div>
          <div className="drop-meta"><span>UP TO 25 MB PER FILE</span><span className="dot-sep">·</span><span>PDF&nbsp; / &nbsp;DOCX&nbsp; / &nbsp;JPG&nbsp; / &nbsp;PNG</span></div>
        </div>

        {files.length > 0 && <div className="file-section"><div className="section-heading"><div><span className="section-index">A</span><h2>Selected documents</h2><span className="count">{files.length}</span></div><button className="text-action" onClick={() => inputRef.current?.click()}><Plus size={15}/> Add files</button></div>
          <div className="file-list">{files.map((file, i) => { const result = results.find((r) => r.filename === file.name); return <div className="file-row" key={`${file.name}-${file.size}-${i}`}><div className="file-icon"><FileText size={17}/></div><div className="file-info"><div className="file-name">{file.name}</div><div className="file-meta">{(file.size / 1024 / 1024).toFixed(file.size < 100000 ? 2 : 1)} MB <span>·</span> {file.name.toLowerCase().match(/\.(png|jpe?g|tiff?|bmp|heic|heif)$/) ? 'Image' : file.name.toLowerCase().endsWith('.pdf') ? 'PDF document' : 'Word document'}</div></div>
            {result ? <span className={`status-pill ${result.verified ? 'complete' : result.status}`}>{result.verified ? <Check size={16}/> : statusIcon(result.status)}{result.verified ? 'BA verified' : result.status === 'complete' ? 'Extracted' : result.status === 'warning' ? 'Review needed' : 'Error'}</span> : <span className="queued">READY</span>}
            {result && result.extracted_text && <button className="icon-button expand-button" aria-label="Show extracted text" onClick={() => setOpen(open === i ? null : i)}><ChevronDown size={17} className={open === i ? 'rotated' : ''}/></button>}
            <button className="icon-button remove-button" aria-label={`Remove ${file.name}`} onClick={() => { removeFile(file.name, file.size); setResults((old) => old.filter((r) => r.filename !== file.name)) }}><X size={16}/></button>
            {result && <>{result.message && <div className={`result-message ${result.status}`}>{result.status === 'warning' && <AlertTriangle size={15}/>}<span>{result.message}{result.ocr_confidence != null && <> <b>Local OCR confidence: {result.ocr_confidence}%</b></>}</span></div>}{open === i && result.extracted_text && <div className={`extracted-text ${result.status === 'warning' && !result.verified ? 'uncertain' : ''}`}><div className="extract-label"><ScanText size={15}/> EXTRACTED TEXT {result.pages ? <span>· {result.pages} {result.pages === 1 ? 'PAGE' : 'PAGES'}</span> : null}{result.ocr_method && <span>· {result.ocr_method === 'gemini_vision' ? 'GEMINI VISION' : 'TESSERACT'}</span>}{result.verified ? <em className="verified-label">BA VERIFIED</em> : result.status === 'warning' && <em>VERIFY AGAINST SOURCE</em>}</div><textarea className="extracted-editor" aria-label={`Review or correct extracted text from ${result.filename}`} value={result.extracted_text} onChange={(e) => setResults((old) => old.map((item) => item.filename === result.filename ? { ...item, extracted_text: e.target.value, verified: false } : item))}/><div className="approval-row"><span>{result.verified ? 'Text approved for draft analysis.' : 'Correct any recognition errors, then confirm the text.'}</span><button className={`approve-text-button ${result.verified ? 'approved' : ''}`} disabled={!result.extracted_text.trim()} onClick={() => setResults((old) => old.map((item) => item.filename === result.filename ? { ...item, verified: true } : item))}>{result.verified ? <><Check size={14}/> Approved</> : <>Approve extracted text <Check size={14}/></>}</button></div></div>}</>}
          </div>})}</div>
          <div className="action-row"><div className="extract-note"><CircleHelp size={15}/> Low-confidence photos can use Gemini Vision when configured.</div><button className="primary-button" disabled={busy || !files.length} onClick={extract}>{busy ? <><LoaderCircle size={16} className="spin"/> Extracting…</> : <>Extract text <ChevronRight size={16}/></>}</button></div>
        </div>}

        {files.length === 0 && <div className="empty-note"><FolderOpen size={16}/><span>Your source files will appear here for review.</span></div>}
        <div className="wizard-footer"><span>{canContinueFromUpload ? 'All extracted text is approved.' : 'Extract and approve each document before continuing.'}</span><button className="primary-button" disabled={!canContinueFromUpload} onClick={() => setSection('knowledge')}>Next: Knowledge Base <ChevronRight size={16}/></button></div>
        <div className="privacy-note"><div className="privacy-icon"><ScanText size={17}/></div><div><b>Review before you proceed</b><span>Low-confidence images use Gemini Vision only when GEMINI_API_KEY is configured, which sends that image to Google's Gemini API. Otherwise local Tesseract is used. Verify all handwriting against the original.</span></div></div>
        <div className="scope-strip"><span>ANALYSIS FOCUS</span><b>Waste stream assessment</b><i/><b>Sampling &amp; classification</b><i/><b>Treatment &amp; recovery</b></div>
        </>}
      </section>
    </main>
  </div>
}

export default App
