"""Generate fake Japanese mail attachments for the local smoke test."""
import sys
from pathlib import Path
from PIL import Image
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

folder = Path(sys.argv[1])
folder.mkdir(parents=True, exist_ok=True)
pdfmetrics.registerFont(TTFont("Fixture", sys.argv[2]))
pdf = canvas.Canvas(str(folder / "arrangement-test.pdf"), invariant=1)
pdf.setFont("Fixture", 12)
for index, text in enumerate([
    "現場名：匿名現場", "作業日：2026年12月4日", "開始予定：8:30", "終了予定：10:30",
    "住所：架空町1", "割り振りメンバー：検証員A", "担当エンジニア：検証員B", "注意事項：養生確認",
]):
    pdf.drawString(65, 780 - 25 * index, text)
pdf.save()
image = folder / "arrangement-test.png"
Image.new("RGB", (16, 16), "blue").save(image)
pdf = canvas.Canvas(str(folder / "arrangement-image.pdf"), invariant=1)
pdf.drawImage(str(image), 50, 500, 100, 100)
pdf.save()
