"""Printable course certificate generated entirely within Waresens, in the learner's course language.

Texts come from api/messages.py. Fonts: DejaVu Sans (assets/fonts, Latin, Greek, Cyrillic, Arabic
glyphs), ReportLab's built-in CID fonts for Chinese and Japanese, and Helvetica if the font files are
missing. Arabic is reshaped and reordered (arabic-reshaper + python-bidi) because PDF text has no shaping.
"""
import re
from datetime import date, datetime
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape  # nosemgrep: python.lang.security.use-defused-xml.use-defused-xml -- escape() only encodes text, no XML is parsed
from reportlab.pdfgen import canvas
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont

from api.languages import normalize
from api.messages import message

FONTS_DIR = Path(__file__).resolve().parents[1] / "assets" / "fonts"
_ARABIC = re.compile(r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]")
_KANA = re.compile(r"[\u3040-\u30FF]")
_CJK = re.compile(r"[\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF]")


@lru_cache(maxsize=None)
def _unicode_fonts():
    """(regular, bold) TrueType font names, registered once; Helvetica when the files are absent."""
    try:
        pdfmetrics.registerFont(TTFont("WaresensSans", str(FONTS_DIR / "DejaVuSans.ttf")))
        pdfmetrics.registerFont(TTFont("WaresensSans-Bold", str(FONTS_DIR / "DejaVuSans-Bold.ttf")))
        return "WaresensSans", "WaresensSans-Bold"
    except Exception:
        return "Helvetica", "Helvetica-Bold"


@lru_cache(maxsize=None)
def _cid_font(name):
    pdfmetrics.registerFont(UnicodeCIDFont(name))
    return name


def font_for(text, bold=False):
    """A font able to draw `text`: CID fonts for Japanese/Chinese, the Unicode TrueType font otherwise."""
    text = str(text)
    if _CJK.search(text):
        return _cid_font("HeiseiKakuGo-W5" if _KANA.search(text) else "STSong-Light")
    regular, heavy = _unicode_fonts()
    return heavy if bold else regular


def visual(text):
    """Text as it must be drawn: Arabic letters joined and the line reordered right to left."""
    text = str(text)
    if not _ARABIC.search(text):
        return text
    try:
        import arabic_reshaper
        from bidi import get_display
        return get_display(arabic_reshaper.reshape(text))
    except ImportError:  # optional dependencies missing: draw as is
        return text


def format_date(value, lang):
    if not isinstance(value, (date, datetime)):
        return str(value)
    return value.strftime("%d %b %Y") if lang == "en" else value.strftime("%Y/%m/%d") if lang in ("zh-CN", "ja") else value.strftime("%d/%m/%Y")


def generate_certificate(name, course_title, company_name, lang, completed_at, average_score, logo_path=None):
    out=BytesIO()
    width,height=841.89,595.28
    pdf=canvas.Canvas(out,pagesize=(width,height))
    lang=normalize(lang) or "fr"
    t=lambda key, **values: message(lang, "certificate."+key, **values)
    def centred(x, y, text, size, bold=False):
        pdf.setFont(font_for(text, bold), size); pdf.drawCentredString(x, y, visual(text))
    pdf.setTitle(t("documentTitle", course=course_title))
    pdf.setAuthor(company_name)
    ink=colors.HexColor("#172c32");muted=colors.HexColor("#637377");accent=colors.HexColor("#2c7660")
    pdf.setFillColor(colors.HexColor("#f8faf7"));pdf.rect(0,0,width,height,fill=1,stroke=0)
    pdf.setStrokeColor(colors.HexColor("#c6d5c9"));pdf.setLineWidth(1);pdf.rect(25,25,width-50,height-50,fill=0,stroke=1)
    pdf.setStrokeColor(accent);pdf.setLineWidth(4);pdf.line(46,height-54,113,height-54)
    pdf.setFont("Helvetica-Bold",13);pdf.setFillColor(ink);pdf.drawString(46,height-82,"Waresens")
    pdf.setFont(font_for(company_name),10);pdf.setFillColor(muted);pdf.drawRightString(width-47,height-65,visual(str(company_name)[:80]))
    if logo_path:
        try:
            path=Path(logo_path)
            if path.is_file() and path.stat().st_size<4_000_000:
                pdf.drawImage(ImageReader(str(path)),width-145,height-122,98,40,preserveAspectRatio=True,anchor="ne",mask="auto")
        except Exception:
            pass
    pdf.setFillColor(accent);centred(width/2,455,t("heading"),10,bold=True)
    pdf.setFillColor(ink);centred(width/2,410,t("tagline"),28)
    pdf.setFillColor(muted);centred(width/2,367,t("awardedTo"),11)
    def paragraph(text,y,font,size,color,max_width=680):
        style=ParagraphStyle("cert",fontName=font_for(text,bold=font.endswith("Bold")),fontSize=size,leading=size*1.25,alignment=1,textColor=color)
        p=Paragraph(escape(visual(text)),style);_,h=p.wrap(max_width,110);p.drawOn(pdf,(width-max_width)/2,y-h)
    paragraph(name,346,"Helvetica-Bold",25,ink)
    pdf.setFillColor(muted);centred(width/2,287,t("forCompleting"),11)
    paragraph(course_title,267,"Helvetica-Bold",18,ink)
    pdf.setStrokeColor(colors.HexColor("#d5dfd7"));pdf.setLineWidth(1);pdf.line(100,180,width-100,180)
    pdf.setFillColor(muted)
    centred(270,153,t("completionDate"),10)
    centred(570,153,t("averageScore"),10)
    pdf.setFillColor(ink)
    centred(270,129,format_date(completed_at,lang),15,bold=True)
    centred(570,129,f"{round(average_score)} %" if average_score is not None else t("pathReviewed"),15,bold=True)
    pdf.setFillColor(muted)
    centred(width/2,71,t("footer"),8)
    centred(width/2,55,t("disclaimer"),8)
    pdf.save()
    return out.getvalue()

