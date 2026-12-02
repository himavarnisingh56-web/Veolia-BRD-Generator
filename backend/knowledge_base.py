from __future__ import annotations

import hashlib
import io
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import chromadb
import fitz
from docx import Document
from fastapi import APIRouter, File, Form, UploadFile
from fastapi import HTTPException
from pydantic import BaseModel, Field
from .ocr import extract_image_text

MAX_FILE_BYTES = 25 * 1024 * 1024
ALLOWED_EXTENSIONS = {".pdf", ".docx", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".heic", ".heif"}
EMBEDDING_SIZE = 384
CHUNK_WORDS = 180
CHUNK_OVERLAP = 30
DATA_DIR = Path(__file__).resolve().parent.parent / "data" / "chroma"

router = APIRouter(prefix="/api/knowledge-base", tags=["Knowledge Base"])
client = chromadb.PersistentClient(path=str(DATA_DIR))
collection = client.get_or_create_collection(
    name="veolia_reference_documents",
    metadata={"hnsw:space": "cosine", "description": "Veolia POC reference documents"},
)


def migrate_document_metadata() -> None:
    """Treat records from the earlier single-scope POC as shared references."""
    stored = collection.get(include=["metadatas"])
    changed_ids: list[str] = []
    changed_metadata: list[dict] = []
    for doc_id, metadata in zip(stored["ids"], stored["metadatas"]):
        updated = dict(metadata)
        updated.setdefault("scope", "shared")
        updated.setdefault("client_name", "")
        updated.setdefault("client_key", "")
        updated.setdefault("jurisdiction", "")
        updated.setdefault("jurisdiction_key", "")
        updated.setdefault("document_type", "Other")
        if updated != metadata:
            changed_ids.append(doc_id)
            changed_metadata.append(updated)
    if changed_ids:
        collection.update(ids=changed_ids, metadatas=changed_metadata)


migrate_document_metadata()


class IngestResult(BaseModel):
    filename: str
    status: Literal["added", "duplicate", "error"]
    document_id: str | None = None
    chunks: int = 0
    pages: int | None = None
    message: str | None = None


class KnowledgeDocument(BaseModel):
    document_id: str
    filename: str
    added_at: str
    chunks: int
    pages: int | None = None
    scope: Literal["shared", "client"] = "shared"
    client_name: str = ""
    jurisdiction: str = ""
    document_type: str = "Other"


class SearchRequest(BaseModel):
    query: str = Field(min_length=2, max_length=1000)
    limit: int = Field(default=6, ge=1, le=12)
    client_name: str = Field(default="", max_length=120)
    jurisdiction: str = Field(default="", max_length=120)


class SearchResult(BaseModel):
    source_document: str
    source_page: int | None = None
    text: str
    score: float
    scope: Literal["shared", "client"] = "shared"
    client_name: str = ""
    jurisdiction: str = ""
    document_type: str = "Other"


def embed_text(text: str) -> list[float]:
    """Small local feature-hash embedding for a private, dependency-light POC."""
    tokens = re.findall(r"[\w]+", text.lower(), flags=re.UNICODE)
    vector = [0.0] * EMBEDDING_SIZE
    features = tokens + [f"{left}_{right}" for left, right in zip(tokens, tokens[1:])]
    for feature in features:
        digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
        number = int.from_bytes(digest, "big")
        index = number % EMBEDDING_SIZE
        vector[index] += -1.0 if number & (1 << 63) else 1.0
    norm = math.sqrt(sum(value * value for value in vector))
    return [value / norm for value in vector] if norm else vector


def extract_reference(data: bytes, extension: str) -> tuple[list[tuple[int | None, str]], int | None, str | None]:
    """Return text units with 1-based PDF pages where available, page count, and review note."""
    if extension == ".pdf":
        pdf = fitz.open(stream=data, filetype="pdf")
        pages: list[tuple[int | None, str]] = []
        used_ocr = False
        note: str | None = None
        for index, page in enumerate(pdf):
            text = page.get_text("text").strip()
            if len(text) < 20:
                used_ocr = True
                pixmap = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
                extraction = extract_image_text(pixmap.tobytes("png"))
                text = extraction.text
                if extraction.message:
                    note = extraction.message
            if text:
                pages.append((index + 1, text))
        note = (note or "Scanned pages were OCR processed. Review extracted text against the original.") if used_ocr else None
        return pages, len(pdf), note

    if extension == ".docx":
        document = Document(io.BytesIO(data))
        blocks = [paragraph.text.strip() for paragraph in document.paragraphs if paragraph.text.strip()]
        for table in document.tables:
            for row in table.rows:
                cells = [cell.text.strip().replace("\n", " ") for cell in row.cells]
                if any(cells):
                    blocks.append(" | ".join(cells))
        text = "\n".join(blocks).strip()
        return ([(None, text)] if text else []), None, None

    extraction = extract_image_text(data)
    note = extraction.message or "Image text was OCR processed. Review it against the original, especially handwritten notes."
    return ([(None, extraction.text)] if extraction.text else []), None, note


def split_chunks(text: str, word_limit: int = CHUNK_WORDS, overlap: int = CHUNK_OVERLAP) -> list[str]:
    words = text.split()
    if not words:
        return []
    chunks: list[str] = []
    start = 0
    while start < len(words):
        end = min(start + word_limit, len(words))
        chunks.append(" ".join(words[start:end]))
        if end == len(words):
            break
        start = end - overlap
    return chunks


def existing_by_checksum(checksum: str, scope: str, client_name: str, jurisdiction: str) -> dict | None:
    found = collection.get(where={"$and": [
        {"checksum": {"$eq": checksum}},
        {"scope": {"$eq": scope}},
        {"client_key": {"$eq": client_name.casefold()}},
        {"jurisdiction_key": {"$eq": jurisdiction.casefold()}},
    ]}, include=["metadatas"])
    if not found["metadatas"]:
        return None
    metadata = found["metadatas"][0]
    return {"document_id": metadata["document_id"], "filename": metadata["source_document"]}


@router.post("/documents", response_model=list[IngestResult])
async def add_documents(
    files: list[UploadFile] = File(...),
    scope: Literal["shared", "client"] = Form("shared"),
    client_name: str = Form(""),
    jurisdiction: str = Form(""),
    document_type: str = Form("Other"),
) -> list[IngestResult]:
    results: list[IngestResult] = []
    client_name = client_name.strip()
    jurisdiction = jurisdiction.strip()
    allowed_types = {"Veolia process", "Government rule", "Previous approved BRD", "Client guidance", "Technical reference", "Other"}
    if document_type not in allowed_types:
        document_type = "Other"
    for upload in files:
        filename = Path(upload.filename or "unnamed").name
        extension = Path(filename).suffix.lower()
        if extension not in ALLOWED_EXTENSIONS:
            results.append(IngestResult(filename=filename, status="error", message="Unsupported file type. Add a PDF, DOCX, PNG, JPG, or HEIC image."))
            continue
        data = await upload.read(MAX_FILE_BYTES + 1)
        if len(data) > MAX_FILE_BYTES:
            results.append(IngestResult(filename=filename, status="error", message="File exceeds the 25 MB limit."))
            continue
        checksum = hashlib.sha256(data).hexdigest()
        if scope == "client" and not client_name:
            results.append(IngestResult(filename=filename, status="error", message="Enter a client name for client-specific references."))
            continue
        duplicate = existing_by_checksum(checksum, scope, client_name if scope == "client" else "", jurisdiction)
        if duplicate:
            results.append(IngestResult(filename=filename, status="duplicate", document_id=duplicate["document_id"], message=f"Already in the knowledge base as {duplicate['filename']}.") )
            continue
        try:
            pages, page_count, review_note = extract_reference(data, extension)
            if not pages:
                results.append(IngestResult(filename=filename, status="error", message="No readable text was found. Check the source or try a clearer scan."))
                continue
            document_id = hashlib.sha256(f"{checksum}:{filename}:{scope}:{client_name}:{jurisdiction}".encode()).hexdigest()[:24]
            added_at = datetime.now(timezone.utc).isoformat()
            docs: list[str] = []
            embeddings: list[list[float]] = []
            metadatas: list[dict] = []
            ids: list[str] = []
            for page_number, page_text in pages:
                for chunk_index, chunk in enumerate(split_chunks(page_text)):
                    docs.append(chunk)
                    embeddings.append(embed_text(chunk))
                    metadatas.append({
                        "document_id": document_id,
                        "source_document": filename,
                        "source_page": page_number or 0,
                        "chunk_index": chunk_index,
                        "checksum": checksum,
                        "added_at": added_at,
                        "review_note": review_note or "",
                        "scope": scope,
                        "client_name": client_name if scope == "client" else "",
                        "client_key": client_name.casefold() if scope == "client" else "",
                        "jurisdiction": jurisdiction,
                        "jurisdiction_key": jurisdiction.casefold(),
                        "document_type": document_type,
                    })
                    ids.append(f"{document_id}:{page_number or 0}:{chunk_index}")
            collection.add(ids=ids, documents=docs, embeddings=embeddings, metadatas=metadatas)
            results.append(IngestResult(filename=filename, status="added", document_id=document_id, chunks=len(docs), pages=page_count, message=review_note))
        except Exception as exc:
            results.append(IngestResult(filename=filename, status="error", message=f"Could not add this document: {exc.__class__.__name__}. Check the file and try again."))
    return results


@router.get("/documents", response_model=list[KnowledgeDocument])
def list_documents() -> list[KnowledgeDocument]:
    stored = collection.get(include=["metadatas"])
    grouped: dict[str, dict] = {}
    for metadata in stored["metadatas"]:
        doc_id = metadata["document_id"]
        item = grouped.setdefault(doc_id, {
            "document_id": doc_id,
            "filename": metadata["source_document"],
            "added_at": metadata["added_at"],
            "chunks": 0,
            "pages": set(),
            "scope": metadata.get("scope", "shared"),
            "client_name": metadata.get("client_name", ""),
            "client_key": metadata.get("client_key", ""),
            "jurisdiction": metadata.get("jurisdiction", ""),
            "jurisdiction_key": metadata.get("jurisdiction_key", ""),
            "document_type": metadata.get("document_type", "Other"),
        })
        item["chunks"] += 1
        page = metadata.get("source_page", 0)
        if page:
            item["pages"].add(page)
    output = [KnowledgeDocument(
        document_id=item["document_id"], filename=item["filename"], added_at=item["added_at"],
        chunks=item["chunks"], pages=len(item["pages"]) or None, scope=item["scope"],
        client_name=item["client_name"], jurisdiction=item["jurisdiction"], document_type=item["document_type"],
    ) for item in grouped.values()]
    return sorted(output, key=lambda item: item.added_at, reverse=True)


@router.delete("/documents/{document_id}")
def delete_document(document_id: str) -> dict[str, str]:
    found = collection.get(where={"document_id": document_id}, include=[])
    if not found["ids"]:
        raise HTTPException(status_code=404, detail="Knowledge-base document not found.")
    collection.delete(where={"document_id": document_id})
    return {"status": "deleted"}


@router.post("/search", response_model=list[SearchResult])
def search_knowledge_base(request: SearchRequest) -> list[SearchResult]:
    if collection.count() == 0:
        return []
    jurisdiction = request.jurisdiction.strip()
    client_name = request.client_name.strip()
    jurisdiction_filter = {"$or": [
        {"jurisdiction_key": {"$eq": ""}},
        {"jurisdiction_key": {"$eq": jurisdiction.casefold()}},
    ]} if jurisdiction else {"jurisdiction_key": {"$eq": ""}}
    shared_scope = {"$and": [{"scope": {"$eq": "shared"}}, jurisdiction_filter]}
    if client_name:
        client_scope = {"$and": [
            {"scope": {"$eq": "client"}},
            {"client_key": {"$eq": client_name.casefold()}},
            jurisdiction_filter,
        ]}
        where = {"$or": [shared_scope, client_scope]}
    else:
        where = shared_scope
    found = collection.query(query_embeddings=[embed_text(request.query)], n_results=min(request.limit, collection.count()), where=where, include=["documents", "metadatas", "distances"])
    results: list[SearchResult] = []
    for text, metadata, distance in zip(found["documents"][0], found["metadatas"][0], found["distances"][0]):
        results.append(SearchResult(
            source_document=metadata["source_document"],
            source_page=metadata.get("source_page") or None,
            text=text,
            score=round(max(0.0, min(1.0, 1.0 - float(distance) / 2)), 3),
            scope=metadata.get("scope", "shared"),
            client_name=metadata.get("client_name", ""),
            jurisdiction=metadata.get("jurisdiction", ""),
            document_type=metadata.get("document_type", "Other"),
        ))
    return results
