from __future__ import annotations

import io
from pathlib import Path
from typing import Literal

import fitz
from docx import Document
from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from .analysis import router as analysis_router
from .brd_export import router as brd_export_router
from .knowledge_base import router as knowledge_base_router
from .ocr import extract_image_text

MAX_FILE_BYTES = 25 * 1024 * 1024
ALLOWED_EXTENSIONS = {".pdf", ".docx", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".heic", ".heif"}

app = FastAPI(title="Veolia BRD Generator", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)
app.include_router(knowledge_base_router)
app.include_router(analysis_router)
app.include_router(brd_export_router)


class ExtractionResult(BaseModel):
    filename: str
    status: Literal["complete", "warning", "error"]
    extracted_text: str = ""
    source: Literal["pdf_text", "ocr", "mixed", "docx_text", "none"] = "none"
    pages: int | None = None
    ocr_confidence: int | None = None
    ocr_method: Literal["tesseract", "gemini_vision"] | None = None
    message: str | None = None


class HealthResponse(BaseModel):
    status: str


@app.get("/api/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(status="ok")


def extract_pdf(data: bytes) -> ExtractionResult:
    doc = fitz.open(stream=data, filetype="pdf")
    page_texts: list[str] = []
    confidence_scores: list[int] = []
    used_ocr = False
    ocr_methods: set[str] = set()
    review_messages: list[str] = []
    for page in doc:
        text = page.get_text("text").strip()
        if len(text) < 20:
            used_ocr = True
            pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
            extraction = extract_image_text(pix.tobytes("png"))
            text = extraction.text
            ocr_methods.add(extraction.method)
            if extraction.confidence is not None:
                confidence_scores.append(extraction.confidence)
            if extraction.message:
                review_messages.append(extraction.message)
        page_texts.append(text)
    combined = "\n\n".join(f"[Page {i + 1}]\n{text}" for i, text in enumerate(page_texts) if text)
    if not combined.strip():
        return ExtractionResult(filename="", status="warning", source="none", pages=len(doc), message="No readable text found. This may be a blank, poor-quality, or handwriting-heavy scan; review it manually.")
    average = round(sum(confidence_scores) / len(confidence_scores)) if confidence_scores and "gemini_vision" not in ocr_methods else None
    status = "warning" if used_ocr else "complete"
    message = ("Scanned pages were OCR processed. Review the text against the original, especially handwritten notes. " + " ".join(dict.fromkeys(review_messages))) if used_ocr else None
    method = "gemini_vision" if "gemini_vision" in ocr_methods else ("tesseract" if used_ocr else None)
    return ExtractionResult(filename="", status=status, extracted_text=combined, source="mixed" if used_ocr and any(p.get_text("text").strip() for p in doc) else ("ocr" if used_ocr else "pdf_text"), pages=len(doc), ocr_confidence=average, ocr_method=method, message=message)


def extract_docx(data: bytes) -> ExtractionResult:
    document = Document(io.BytesIO(data))
    blocks = [p.text.strip() for p in document.paragraphs if p.text.strip()]
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip().replace("\n", " ") for cell in row.cells]
            if any(cells):
                blocks.append(" | ".join(cells))
    text = "\n".join(blocks)
    if not text:
        return ExtractionResult(filename="", status="warning", source="docx_text", message="No text was found in this Word document. It may contain only images or unsupported embedded content.")
    return ExtractionResult(filename="", status="complete", extracted_text=text, source="docx_text")


def extract_image(data: bytes) -> ExtractionResult:
    extraction = extract_image_text(data)
    if not extraction.text:
        return ExtractionResult(filename="", status="warning", source="ocr", ocr_confidence=extraction.confidence, ocr_method=extraction.method, message=extraction.message)
    return ExtractionResult(filename="", status="warning", extracted_text=extraction.text, source="ocr", ocr_confidence=extraction.confidence, ocr_method=extraction.method, message=extraction.message)


@app.post("/api/documents/extract", response_model=list[ExtractionResult])
async def extract_documents(files: list[UploadFile] = File(...)) -> list[ExtractionResult]:
    results: list[ExtractionResult] = []
    for upload in files:
        filename = Path(upload.filename or "unnamed").name
        extension = Path(filename).suffix.lower()
        if extension not in ALLOWED_EXTENSIONS:
            results.append(ExtractionResult(filename=filename, status="error", message="Unsupported file type. Upload a PDF, DOCX, PNG, JPG, or HEIC image."))
            continue
        data = await upload.read(MAX_FILE_BYTES + 1)
        if len(data) > MAX_FILE_BYTES:
            results.append(ExtractionResult(filename=filename, status="error", message="File exceeds the 25 MB limit."))
            continue
        try:
            if extension == ".pdf":
                result = extract_pdf(data)
            elif extension == ".docx":
                result = extract_docx(data)
            else:
                result = extract_image(data)
            result.filename = filename
            results.append(result)
        except Exception as exc:
            results.append(ExtractionResult(filename=filename, status="error", message=f"Could not read this file: {exc.__class__.__name__}. Check that the file is valid and try again."))
    return results
