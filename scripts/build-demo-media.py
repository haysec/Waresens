"""Build original local teaching media. Dev-only: pip install reportlab pillow imageio-ffmpeg."""
from pathlib import Path
import json
import subprocess
import textwrap
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "content" / "media" / "native"
OUTPUT.mkdir(parents=True, exist_ok=True)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
pdfmetrics.registerFont(TTFont("Sensi", FONT))
pdfmetrics.registerFont(TTFont("SensiBold", BOLD))
CONTENT = {
 "fr": {
  "title": "Quatre réflexes\npour garder le contrôle",
  "subtitle": "Une demande urgente ? Prenez le temps de vérifier.",
  "steps": [
   ["Faire une pause", "Une urgence inhabituelle ou une demande de secret doit vous faire ralentir. Ne cliquez pas et n'envoyez rien sous pression."],
   ["Vérifier autrement", "Contactez la personne par un canal déjà connu : annuaire interne ou application habituelle. N'utilisez pas le numéro fourni dans le message suspect."],
   ["Protéger son accès", "Utilisez un mot de passe unique, un gestionnaire approuvé et l'authentification multifacteur. Ne communiquez jamais un code de validation à un interlocuteur."],
   ["Signaler rapidement", "Signalez le message ou l'incident par le canal interne prévu. Si vous avez cliqué, dites-le : une alerte rapide aide l'équipe à réagir."]
  ],
  "footer": "À adapter aux procédures de votre organisation.",
  "label": "LES BONS RÉFLEXES / AIDE-MÉMOIRE",
 },
 "en": {
  "title": "Four habits\nto stay in control",
  "subtitle": "An urgent request? Take the time to check.",
  "steps": [
   ["Pause before acting", "Unusual urgency or a request for secrecy is a reason to slow down. Do not click or send information under pressure."],
   ["Verify independently", "Contact the person through a channel you already trust: your internal directory or usual app. Do not use the number in the suspicious message."],
   ["Protect your access", "Use a unique password, an approved password manager and multifactor authentication. Never give a verification code to someone who asks for it."],
   ["Report promptly", "Report the message or incident through your internal reporting channel. If you clicked, say so: early reporting helps your team respond."]
  ],
  "footer": "Adapt these habits to your organisation's procedures.",
  "label": "SECURITY HABITS / QUICK REFERENCE",
 }
}
def wrap_pixels(text, font, width, draw):
 lines, line = [], ""
 for word in text.split():
  test = (line + " " + word).strip()
  if draw.textlength(test, font=font) > width and line:
   lines.append(line); line = word
  else: line = test
 if line: lines.append(line)
 return lines

for lang, data in CONTENT.items():
 pdf = canvas.Canvas(str(OUTPUT / f"memo-{lang}.pdf"), pagesize=(595.28, 841.89))
 pdf.setTitle("SensiApp - " + data["title"].replace("\n", " "))
 pdf.setAuthor("SensiApp")
 pdf.setFillColor(HexColor("#10151d")); pdf.rect(0, 0, 596, 842, fill=1, stroke=0)
 pdf.setFillColor(HexColor("#ee6469")); pdf.roundRect(38, 769, 29, 31, 7, fill=1, stroke=0)
 pdf.setFillColor(HexColor("#ffffff")); pdf.setFont("SensiBold", 18); pdf.drawString(79, 777, "SensiApp")
 pdf.setFillColor(HexColor("#9eabbc")); pdf.setFont("Sensi", 8); pdf.drawString(38, 743, data["label"])
 pdf.setFillColor(HexColor("#ffffff")); pdf.setFont("SensiBold", 28)
 for j, line in enumerate(data["title"].split("\n")): pdf.drawString(38, 695-j*36, line)
 pdf.setFillColor(HexColor("#b5c1cf")); pdf.setFont("Sensi", 10); pdf.drawString(38, 628, data["subtitle"])
 y = 591
 for i, (title, body) in enumerate(data["steps"]):
  pdf.setFillColor(HexColor("#1a2430")); pdf.roundRect(38, y-100, 519, 96, 10, fill=1, stroke=0)
  pdf.setFillColor(HexColor("#79deb5")); pdf.setFont("SensiBold", 16); pdf.drawString(54, y-32, f"0{i+1}")
  pdf.setFillColor(HexColor("#ffffff")); pdf.setFont("SensiBold", 13); pdf.drawString(93, y-30, title)
  pdf.setFillColor(HexColor("#c3ccd8")); pdf.setFont("Sensi", 9.5)
  lines = textwrap.wrap(body, width=77)
  for j, line in enumerate(lines): pdf.drawString(93, y-49-j*14, line)
  y -= 114
 pdf.setFillColor(HexColor("#9eabbc")); pdf.setFont("Sensi", 8); pdf.drawString(38, 94, data["footer"])
 pdf.setFont("Sensi", 7); pdf.drawString(38, 64, "Sources : CISA Secure Our World / NIST - conseils de sensibilisation")
 pdf.drawString(38, 48, "SensiApp | Formation interne | 2026"); pdf.drawRightString(557, 48, "01 / 01")
 pdf.save()

 # Silent animated slide video; all on-screen text is duplicated in the course transcript.
 video = imageio_ffmpeg.write_frames(str(OUTPUT / f"reflexes-{lang}.mp4"), (1280,720),
     fps=10, codec="libx264", quality=7, pix_fmt_out="yuv420p",
     output_params=["-movflags","+faststart"], macro_block_size=16)
 video.send(None)
 title_font=ImageFont.truetype(BOLD,44)
 body_font=ImageFont.truetype(FONT,30)
 small_font=ImageFont.truetype(FONT,21)
 number_font=ImageFont.truetype(BOLD,102)
 for frame in range(360):
  index=min(frame//90,3); title, body=data["steps"][index]
  im=Image.new("RGB",(1280,720),"#10151d"); draw=ImageDraw.Draw(im)
  draw.rounded_rectangle((54,42,104,94),radius=12,fill="#d44850")
  draw.text((122,48),"SensiApp",font=ImageFont.truetype(BOLD,31),fill="white")
  draw.text((54,143),data["label"],font=small_font,fill="#9eabbc")
  draw.rounded_rectangle((54,197,1226,605),radius=24,fill="#1a2430")
  draw.text((84,250),f"0{index+1}",font=number_font,fill="#79deb5")
  draw.text((275,249),title,font=title_font,fill="white")
  for j,line in enumerate(wrap_pixels(body,body_font,850,draw)):
   draw.text((275,334+j*44),line,font=body_font,fill="#c3ccd8")
  draw.text((54,637),data["footer"],font=small_font,fill="#9eabbc")
  draw.text((1113,637),f"{index+1} / 4",font=small_font,fill="#9eabbc")
  draw.rounded_rectangle((54,691,1226,699),radius=4,fill="#273140")
  draw.rounded_rectangle((54,691,54+max(8,int(1172*(frame+1)/360)),699),radius=4,fill="#ee6469")
  video.send(im.tobytes())
 video.close()
 (OUTPUT/f"transcript-{lang}.txt").write_text("\n\n".join(t+"\n"+b for t,b in data["steps"]),encoding="utf-8")
 print(f"Created {lang} PDF and 36-second video")


