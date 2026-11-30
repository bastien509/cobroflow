"""Builds the invented sample files in web/samples/:
- libreta.jpg: a handwritten-style accounts-receivable notebook page (fiado ledger), with a TOTAL line.
- cuentas-por-cobrar.xlsx: a typical export from an accounting system (written with zipfile, no extra deps).
Every name, phone and amount is invented. Run: python client/tools/make_samples.py
"""
import random
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(__file__).resolve().parents[2] / 'web' / 'samples'
OUT.mkdir(parents=True, exist_ok=True)
FONTS = Path('C:/Windows/Fonts')


def ledger():
    random.seed(7)
    W, H = 1100, 1400
    img = Image.new('RGB', (W, H), (250, 247, 236))
    d = ImageDraw.Draw(img)
    for y in range(170, H, 62):  # ruled lines
        d.line([(40, y), (W - 40, y)], fill=(170, 195, 220), width=2)
    d.line([(120, 0), (120, H)], fill=(225, 140, 140), width=3)  # margin
    hand = ImageFont.truetype(str(FONTS / 'segoepr.ttf'), 40)
    hand_b = ImageFont.truetype(str(FONTS / 'segoeprb.ttf'), 46)
    ink = (28, 42, 110)
    d.text((150, 80), 'Cuentas por cobrar - Noviembre', font=hand_b, fill=ink)
    rows = [
        ('Doña Carmen Rosario', '4,500', 'vence 20/11'),
        ('Junior (taller)', '12,800', 'vence 25/11'),
        ('Ferretería El Progreso', '38,000', 'vence 15/11'),
        ('Yolanda Batista', '2,750', 'vence 28/11'),
        ('Colmado Hnos. Peña', '9,300', 'vence 22/11'),
        ('Wilson Mota', '6,200', 'abonó 2,000'),
    ]
    y = 190
    for i, (name, amt, note) in enumerate(rows, 1):
        jitter = random.randint(-4, 4)
        d.text((140, y + jitter), f'{i}. {name}', font=hand, fill=ink)
        d.text((690, y + random.randint(-3, 3)), f'${amt}', font=hand, fill=ink)
        d.text((870, y + 10 + random.randint(-3, 3)), note, font=ImageFont.truetype(str(FONTS / 'segoepr.ttf'), 28), fill=(60, 70, 120))
        y += 124
    d.line([(660, y - 20), (860, y - 20)], fill=ink, width=3)
    d.text((440, y), 'TOTAL', font=hand_b, fill=(160, 20, 30))
    d.text((680, y), '$73,550', font=hand_b, fill=(160, 20, 30))
    d.text((150, y + 150), 'Llamar a Junior el viernes', font=ImageFont.truetype(str(FONTS / 'segoepr.ttf'), 30), fill=(60, 70, 120))
    d.text((W - 330, H - 70), 'EJEMPLO · datos inventados', font=ImageFont.truetype(str(FONTS / 'segoeui.ttf'), 24), fill=(150, 150, 150))
    # Photo feel: slight rotation, vignette, blur.
    img = img.rotate(-1.6, resample=Image.BICUBIC, expand=True, fillcolor=(120, 110, 95))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    shade = Image.new('L', img.size, 255)
    sd = ImageDraw.Draw(shade)
    w, h = img.size
    for k in range(60):
        sd.rectangle([k * 3, k * 3, w - k * 3, h - k * 3], outline=int(255 * (k / 60)))
    img = Image.composite(img, Image.new('RGB', img.size, (90, 80, 65)), shade.filter(ImageFilter.GaussianBlur(25)))
    img.save(OUT / 'libreta.jpg', quality=86)


def col(n):
    s = ''
    n += 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def xlsx():
    header = ['No. Factura', 'Cliente', 'Fecha emisión', 'Fecha vencimiento', 'Monto factura', 'Abonos', 'Balance pendiente', 'Teléfono']
    data = [
        ['B0100004512', 'Distribuidora Hermanos Almonte', 46310, 46340, 64500, 0, 64500, '809-555-0301'],
        ['B0100004518', 'Constructora Las Colinas', 46302, 46332, 118000, 40000, 78000, '829-555-0302'],
        ['B0100004523', 'Supermercado La Fe', 46318, 46348, 27350, 0, 27350, '849-555-0303'],
        ['B0100004529', 'Auto Repuestos Moca', 46325, 46355, 15800, 5800, 10000, '809-555-0304'],
        ['B0100004533', 'Hotel Costa Ámbar', 46327, 46357, 92000, 0, 92000, '829-555-0305'],
        ['B0100004540', 'Panadería San José', 46335, 46365, 8400, 0, 8400, '809-555-0306'],
        ['', 'TOTAL', '', '', 326050, 45800, 280250, ''],
    ]
    rows = [header] + data
    shared = []
    def si(v):
        if v not in shared:
            shared.append(v)
        return shared.index(v)
    sheet_rows = []
    for r, row in enumerate(rows, 1):
        cells = []
        for c, v in enumerate(row):
            ref = f'{col(c)}{r}'
            if isinstance(v, (int, float)):
                style = ' s="1"' if c in (2, 3) and r > 1 else ''
                cells.append(f'<c r="{ref}"{style}><v>{v}</v></c>')
            elif v != '':
                cells.append(f'<c r="{ref}" t="s"><v>{si(v)}</v></c>')
        sheet_rows.append(f'<row r="{r}">{"".join(cells)}</row>')
    files = {
        '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
        '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Cuentas por cobrar" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
        'xl/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>',
        'xl/worksheets/sheet1.xml': f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{"".join(sheet_rows)}</sheetData></worksheet>',
        'xl/sharedStrings.xml': f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(shared)}" uniqueCount="{len(shared)}">{"".join(f"<si><t>{escape(s)}</t></si>" for s in shared)}</sst>',
    }
    with zipfile.ZipFile(OUT / 'cuentas-por-cobrar.xlsx', 'w', zipfile.ZIP_DEFLATED) as z:
        for name, body in files.items():
            z.writestr(name, body)


if __name__ == '__main__':
    ledger()
    xlsx()
    print('samples written to', OUT)
