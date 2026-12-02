# Veolia BRD Generator — POC

This local POC covers Veolia waste management **Assessment, Sampling & Classification** only.

## Working steps

1. **Upload documents** — extracts text from PDF, DOCX, and images. PyMuPDF and python-docx read digital text; Tesseract handles scanned pages and images. Low-confidence text can use Gemini Vision when `GEMINI_API_KEY` is configured. Handwriting and every OCR result still need human verification.
2. **Knowledge base** — extracts and chunks reference documents, stores chunks and source metadata in local ChromaDB, and supports adding, searching, and removing shared or client-specific references. Use client and jurisdiction fields to scope retrieval. PDF sources retain page numbers. The current POC uses local feature-hash embeddings, which work best when search language resembles source language.
3. **Preview, generate, and export BRD** — the guided flow previews uploaded text and client/jurisdiction-matched knowledge-base excerpts before generation. The BA can exclude reference passages. A preview token ensures the same reference set is used by one LangGraph BRD Analyst to return a Pydantic-validated draft through Gemini. The final Word/PDF export contains BRD section content only; it omits source citations, evidence labels, and analysis commentary. An optional DOCX BRD template supplies formatting only; its body text is removed and the template is never sent to Gemini. PDF export is shown when LibreOffice is installed on the backend computer.

## Requirements

- Node.js and npm
- Python 3.10+
- Tesseract OCR (`brew install tesseract` on macOS)
- Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey)

## Configure Gemini

Create `.env` in the project root. Keep the API key private and do not commit it:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
```

## Run locally

Open two terminals in VS Code at the project folder.

Terminal 1 — backend:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

Terminal 2 — frontend:

```bash
npm install
npm run dev
```

Open the Vite URL shown in the terminal (usually <http://localhost:5173>). Follow the **Next** buttons: upload and extract requirements, edit and approve each extracted text, optionally add knowledge-base references, then preview the exact matching excerpts. Choose which reference passages to include and continue to generate the BRD. Select client and jurisdiction context so retrieval includes shared references plus matching client and jurisdiction materials. Optionally upload a DOCX BRD template for formatting, then download the clean Word document or PDF if LibreOffice is available.

Each upload is limited to 25 MB. Images may be sent to Gemini for transcription when OCR confidence is low and the API key is configured; otherwise local Tesseract is used. Analysis sends extracted requirements and retrieved reference excerpts to Gemini. ChromaDB data is stored under `data/chroma/`. This local POC stores extracted chunks and metadata, not uploaded originals. User sign-in and production tenant access controls are not implemented.
