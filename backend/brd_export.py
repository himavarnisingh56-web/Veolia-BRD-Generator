from __future__ import annotations

import io
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Literal

from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml.ns import qn
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse

from .analysis import BRDAnalysis

router = APIRouter(prefix="/api/brd", tags=["BRD Export"])
MAX_TEMPLATE_BYTES = 15 * 1024 * 1024

BRD_SECTIONS = [
    ("executive_summary", "Executive Summary"),
    ("business_objectives", "Business Objectives"),
    ("scope", "Scope"),
    ("out_of_scope", "Out of Scope"),
    ("stakeholders", "Stakeholders"),
    ("functional_requirements", "Functional Requirements"),
    ("non_functional_requirements", "Non-Functional Requirements"),
    ("business_rules", "Business Rules"),
    ("assumptions", "Assumptions"),
    ("dependencies", "Dependencies"),
    ("risks", "Risks"),
    ("open_questions", "Open Questions"),
    ("acceptance_criteria", "Acceptance Criteria"),
]


def find_soffice() -> str | None:
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found
    mac_path = Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")
    return str(mac_path) if mac_path.exists() else None


def _remove_template_body_content(document) -> None:
    body = document._element.body
    for element in list(body):
        if element.tag != qn("w:sectPr"):
            body.remove(element)

    # Keep template images, page numbers, and layout, but remove inherited prose.
    for section in document.sections:
        parts = (
            section.header, section.footer,
            section.first_page_header, section.first_page_footer,
            section.even_page_header, section.even_page_footer,
        )
        for part in parts:
            for text_node in part._element.xpath(".//w:t"):
                parent = text_node.getparent()
                if parent is not None:
                    parent.remove(text_node)


def _new_document(template_bytes: bytes | None):
    if template_bytes:
        try:
            document = Document(io.BytesIO(template_bytes))
        except Exception:
            raise HTTPException(status_code=400, detail="The uploaded template is not a readable DOCX file.") from None
        _remove_template_body_content(document)
        return document

    document = Document()
    section = document.sections[0]
    section.top_margin = Inches(0.75)
    section.bottom_margin = Inches(0.75)
    section.left_margin = Inches(0.85)
    section.right_margin = Inches(0.85)
    for style_name in ("Normal", "Title", "Heading 1"):
        style = document.styles[style_name]
        style.font.name = "Aptos"
        style._element.rPr.rFonts.set(qn("w:eastAsia"), "Aptos")
    document.styles["Normal"].font.size = Pt(10.5)
    document.styles["Normal"].font.color.rgb = RGBColor(42, 52, 47)
    document.styles["Title"].font.size = Pt(22)
    document.styles["Title"].font.bold = True
    document.styles["Title"].font.color.rgb = RGBColor(21, 67, 54)
    document.styles["Heading 1"].font.size = Pt(15)
    document.styles["Heading 1"].font.bold = True
    document.styles["Heading 1"].font.color.rgb = RGBColor(21, 67, 54)
    return document


def build_final_brd_docx(analysis: BRDAnalysis, template_bytes: bytes | None = None) -> bytes:
    document = _new_document(template_bytes)
    document.add_paragraph("Business Requirements Document", style="Title")
    for field_name, title in BRD_SECTIONS:
        points = getattr(analysis, field_name)
        if not points:
            continue
        document.add_heading(title, level=1)
        for point in points:
            text = point.text.strip()
            if text:
                paragraph = document.add_paragraph(style="List Bullet")
                paragraph.add_run(text)

    document.core_properties.title = "Business Requirements Document"
    document.core_properties.subject = "Business requirements"
    document.core_properties.author = ""
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _convert_docx_to_pdf(docx_bytes: bytes) -> bytes:
    soffice = find_soffice()
    if not soffice:
        raise HTTPException(status_code=501, detail="PDF export needs LibreOffice installed. Word export is available without it.")

    with tempfile.TemporaryDirectory(prefix="veolia-brd-") as temporary:
        root = Path(temporary)
        source = root / "Business_Requirements_Document.docx"
        output = root / "output"
        profile = root / "profile"
        output.mkdir()
        source.write_bytes(docx_bytes)
        command = [
            soffice, "--headless", f"-env:UserInstallation={profile.as_uri()}",
            "--convert-to", "pdf", "--outdir", str(output), str(source),
        ]
        try:
            subprocess.run(command, check=True, capture_output=True, timeout=90)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError):
            raise HTTPException(status_code=500, detail="LibreOffice could not convert the BRD to PDF. Download the Word file or check the LibreOffice installation.") from None
        pdf_path = output / "Business_Requirements_Document.pdf"
        if not pdf_path.exists() or not pdf_path.stat().st_size:
            raise HTTPException(status_code=500, detail="PDF conversion produced no file. Download the Word file or retry the export.")
        return pdf_path.read_bytes()


@router.get("/formats")
def export_formats() -> dict[str, bool]:
    return {"docx": True, "pdf": find_soffice() is not None}


@router.post("/export")
async def export_brd(
    analysis_json: str = Form(...),
    file_format: Literal["docx", "pdf"] = Form("docx"),
    template: UploadFile | None = File(None),
) -> StreamingResponse:
    try:
        analysis = BRDAnalysis.model_validate_json(analysis_json)
    except Exception:
        raise HTTPException(status_code=422, detail="The BRD content is invalid. Generate the draft again before exporting.") from None

    template_bytes = None
    if template and template.filename:
        if Path(template.filename).suffix.lower() != ".docx":
            raise HTTPException(status_code=400, detail="Upload a DOCX BRD template. The template is used for formatting only.")
        template_bytes = await template.read(MAX_TEMPLATE_BYTES + 1)
        if len(template_bytes) > MAX_TEMPLATE_BYTES:
            raise HTTPException(status_code=413, detail="The template exceeds the 15 MB limit.")

    docx_bytes = build_final_brd_docx(analysis, template_bytes)
    if file_format == "pdf":
        content = _convert_docx_to_pdf(docx_bytes)
        media_type = "application/pdf"
        filename = "Business_Requirements_Document.pdf"
    else:
        content = docx_bytes
        media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        filename = "Business_Requirements_Document.docx"

    headers = {"Content-Disposition": f'attachment; filename="{filename}"'}
    return StreamingResponse(io.BytesIO(content), media_type=media_type, headers=headers)
