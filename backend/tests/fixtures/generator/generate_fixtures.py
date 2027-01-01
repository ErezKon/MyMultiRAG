"""
Generate the Phase 3 ingestion test fixtures into the directory given as argv[1].

Run it through ./scripts/generate-fixtures.sh (python:3.11-slim container with Pillow, fpdf2,
python-docx, openpyxl and the DejaVu fonts). The generated files are committed; re-running the
script rewrites them.

Hebrew rendering: when Pillow has libraqm (bidi + shaping) the text is laid out RTL
natively; otherwise the Hebrew runs are reversed into visual order by hand. Hebrew letters have
no contextual shaping, so the visual result (and therefore OCR) is the same either way.
"""
import csv
import os
import sys

from PIL import Image, ImageDraw, ImageFont, features

OUT = sys.argv[1]
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
HAS_RAQM = features.check("raqm")

HE_TITLE = "פוליסת ביטוח רכב"
HE_LINE = "מספר רכב 12-345-67 בתוקף עד 31.12.2027"
EN_TITLE = "Car insurance policy"
EN_LINE = "Policy number AB-12345 valid until 2027"


def path(name: str) -> str:
    return os.path.join(OUT, name)


def visual(text: str) -> str:
    """Logical → visual order for a Hebrew line without raqm (digits/latin runs kept LTR)."""
    if HAS_RAQM:
        return text
    # Reverse the whole line, then re-reverse each run of LTR characters (digits, latin, dots).
    rev = text[::-1]
    out, run = [], []
    for ch in rev:
        if ch.isascii() and (ch.isalnum() or ch in ".-:/"):
            run.append(ch)
        else:
            if run:
                out.append("".join(reversed(run)))
                run = []
            out.append(ch)
    if run:
        out.append("".join(reversed(run)))
    return "".join(out)


def draw_line(draw: ImageDraw.ImageDraw, xy, text: str, font, rtl: bool) -> None:
    if rtl and HAS_RAQM:
        draw.text(xy, text, font=font, fill="black", direction="rtl", language="he")
    else:
        draw.text(xy, visual(text) if rtl else text, font=font, fill="black")


def render_page(width: int, height: int, lines) -> Image.Image:
    """White page with black text lines: [(text, size, bold, rtl)]."""
    img = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(img)
    y = 60
    for text, size, bold, rtl in lines:
        font = ImageFont.truetype(FONT_BOLD if bold else FONT, size)
        if rtl and HAS_RAQM:
            w = draw.textlength(text, font=font, direction="rtl", language="he")
        else:
            w = draw.textlength(visual(text) if rtl else text, font=font)
        x = width - 60 - w if rtl else 60
        draw_line(draw, (x, y), text, font, rtl)
        y += int(size * 1.8)
    return img


def make_png() -> None:
    img = render_page(1400, 420, [
        (EN_TITLE, 48, True, False),
        (HE_TITLE, 48, True, True),
        (EN_LINE, 36, False, False),
        (HE_LINE, 36, False, True),
    ])
    img.save(path("hebrew-english.png"))


def make_scanned_pdf() -> None:
    # A4 at 150 DPI, image only (no text layer) — exercises the pdftoppm → vision/OCR path.
    img = render_page(1240, 1754, [
        ("Scanned receipt", 56, True, False),
        ("Total amount 1,250 NIS paid in cash", 40, False, False),
        ("קבלה על תשלום", 56, True, True),
        ("סכום כולל 1,250 שקלים", 40, False, True),
    ])
    img.save(path("scanned.pdf"), "PDF", resolution=150.0)


def make_text_pdf() -> None:
    from fpdf import FPDF

    pdf = FPDF(format="A4")
    pdf.add_font("DejaVu", "", FONT)
    pdf.add_font("DejaVu", "B", FONT_BOLD)
    shaping = False
    try:
        pdf.set_text_shaping(True)
        shaping = True
    except Exception as exc:  # uharfbuzz missing → Hebrew page written in visual order
        print("fpdf2 text shaping unavailable:", exc)

    pdf.add_page()
    pdf.set_font("DejaVu", "B", 18)
    pdf.cell(0, 12, "Home maintenance guide", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("DejaVu", "", 12)
    for line in [
        "The boiler was serviced on 2026-03-14 by Cohen Plumbing.",
        "Next service is due in March 2027. Warranty number W-778899.",
        "The roof was inspected in 2025 and no leaks were found.",
    ]:
        pdf.multi_cell(0, 8, line, new_x="LMARGIN", new_y="NEXT")

    pdf.add_page()
    pdf.set_font("DejaVu", "B", 18)
    he_title = "מדריך תחזוקת הבית"
    he_body = "הדוד עבר טיפול בתאריך 14.03.2026 על ידי אינסטלציה כהן."
    pdf.cell(0, 12, he_title if shaping else visual(he_title), align="R", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("DejaVu", "", 12)
    pdf.multi_cell(0, 8, he_body if shaping else visual(he_body), align="R", new_x="LMARGIN", new_y="NEXT")
    pdf.output(path("sample.pdf"))


def make_locked_pdf() -> None:
    # Needs a password to open: must be refused as a chat attachment.
    from fpdf import FPDF

    pdf = FPDF(format="A4")
    pdf.set_encryption(owner_password="owner", user_password="secret")
    pdf.add_page()
    pdf.set_font("Helvetica", size=12)
    pdf.cell(0, 10, "Locked document")
    pdf.output(path("locked.pdf"))


def make_docx() -> None:
    from docx import Document

    doc = Document()
    doc.add_heading("חוזה שכירות", level=1)
    doc.add_paragraph("השוכר: ישראל ישראלי. המשכיר: דנה כהן.")
    doc.add_paragraph("דמי השכירות החודשיים הם 5,400 ש\"ח, לתשלום עד ה-10 בכל חודש.")
    doc.add_paragraph("Lease agreement — English summary: monthly rent is 5,400 NIS.")
    doc.save(path("hebrew.docx"))


def make_xlsx() -> None:
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Expenses"
    ws.append(["תאריך", "תיאור", "סכום"])
    rows = [
        ("2026-01-05", "חשמל", 420),
        ("2026-01-12", "מים", 180),
        ("2026-02-03", "ארנונה", 960),
        ("2026-02-20", "Internet", 99),
    ]
    for r in rows:
        ws.append(list(r))
    income = wb.create_sheet("Income")
    income.append(["Month", "Source", "Amount"])
    income.append(["January", "Salary", 18000])
    income.append(["February", "Salary", 18000])
    income.append(["February", "דיבידנד", 350])
    wb.save(path("two-sheets.xlsx"))


def make_csv() -> None:
    # UTF-8 with BOM (as Excel writes it) — the parser must strip the BOM.
    with open(path("portfolio.csv"), "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["Ticker", "שם החברה", "Shares", "Note"])
        w.writerow(["TEVA", "טבע", 120, "long term"])
        w.writerow(["NICE", "נייס", 15, "multi\nline note"])
        w.writerow(["AAPL", "Apple", 30, "בדיקה"])


def make_md() -> None:
    text = (
        "# הערות רכב\n\n"
        "הטיפול הבא ברכב: **15,000 ק\"מ**.\n\n"
        "## Car notes\n\n"
        "- Tyre pressure: 32 PSI\n"
        "- License plate 12-345-67\n"
    )
    with open(path("notes.md"), "w", encoding="utf-8") as fh:
        fh.write(text)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    print("raqm available:", HAS_RAQM)
    make_png()
    make_scanned_pdf()
    make_text_pdf()
    make_locked_pdf()
    make_docx()
    make_xlsx()
    make_csv()
    make_md()
    print("fixtures written to", OUT)
