"""Make the R1 test documents: a long PDF, a Word file and a workbook.

Each holds a few facts that appear nowhere else (the "needles"), so a test can
ask for one and check that the answer found the right page. The PDF is written
by hand, page by page, because no PDF library is installed; it uses only the
built-in Helvetica font, which every reader has.

    python scripts/e2e/make-fixtures.py <output folder>
"""

import sys
import zipfile
from pathlib import Path

import openpyxl

SUBSYSTEMS = [
    "hydraulic pump", "proportional control valve", "ram guide rails", "electrical cabinet",
    "safety light curtain", "central lubrication", "oil cooler", "pressure transducer",
    "main cylinder", "bolster plate", "die cushion", "operator console",
]
ACTIONS = [
    "Inspect {s} for leaks, cracks and loose fasteners before each shift.",
    "Record the {s} readings in the logbook at the end of every week.",
    "Tighten the {s} mounting bolts to the torque in table {t}.",
    "Clean the {s} with a lint-free cloth; never use compressed air near seals.",
    "If the {s} shows a fault code, stop the press and isolate the main supply.",
    "Replace worn parts of the {s} only with genuine spares from the parts list.",
    "Check that the {s} guard is closed and the interlock is working.",
    "Allow the {s} to cool for at least {m} minutes before opening it.",
]

NEEDLES = {
    12: "The maximum working pressure of the system is 315 bar. The main relief valve is set to 330 bar and sealed by the manufacturer.",
    37: "Replace the main cylinder seal every 1,800 operating hours using seal kit HK-7731. Bleed the cylinder twice after fitting.",
    52: "The safety light curtain has a response time of 14 ms. The minimum safety distance from the die area is 420 mm.",
}

PAGES = 60


# Two revisions of one manual, for the document exam (scripts/gate/documents.mjs).
# The value and its page both change, so an answer from the old one shows.
REVISIONS = {
    "Revision B, March 2024": {37: NEEDLES[37]},
    "Revision C, September 2026": {41: "Replace the main cylinder seal every 1,200 operating hours using seal kit HK-7790. Bleed the cylinder twice after fitting."},
}


def page_lines(n: int, revision: str = "") -> list[str]:
    s = SUBSYSTEMS[n % len(SUBSYSTEMS)]
    needles = REVISIONS.get(revision, NEEDLES)
    lines = [f"HP-400 Hydraulic Press - Maintenance Manual - Section {n}: {s.title()}", revision]
    for i in range(18):
        a = ACTIONS[(n + i) % len(ACTIONS)]
        lines.append(f"{n}.{i + 1} " + a.format(s=s, t=(n % 9) + 1, m=10 + (n % 5) * 5))
    if n in needles:
        lines += ["", "IMPORTANT:"] + wrap(needles[n], 95)
    lines += ["", f"Page {n} of {PAGES}"]
    return lines


def wrap(text: str, width: int) -> list[str]:
    out, line = [], ""
    for w in text.split():
        if len(line) + len(w) + 1 > width:
            out.append(line)
            line = w
        else:
            line = f"{line} {w}".strip()
    return out + [line]


def pdf_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def write_pdf(path: Path, revision: str = "") -> None:
    objects: list[bytes] = []

    def add(body: str | bytes) -> int:
        objects.append(body.encode("latin-1") if isinstance(body, str) else body)
        return len(objects)

    font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    pages_id = len(objects) + 2 * PAGES + 1  # the Pages object comes right after every page
    kids = []
    for n in range(1, PAGES + 1):
        ops = ["BT", "/F1 10 Tf", "13 TL", "50 790 Td"]
        for line in page_lines(n, revision):
            ops.append(f"({pdf_escape(line)}) Tj T*")
        ops.append("ET")
        stream = "\n".join(ops).encode("latin-1")
        content = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
        kids.append(add(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 595 842] "
            f"/Resources << /Font << /F1 {font} 0 R >> >> /Contents {content} 0 R >>"
        ))
    assert add(f"<< /Type /Pages /Kids [{' '.join(f'{k} 0 R' for k in kids)}] /Count {PAGES} >>") == pages_id
    catalog = add(f"<< /Type /Catalog /Pages {pages_id} 0 R >>")

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for o in offsets:
        out += b"%010d 00000 n \n" % o
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, catalog, xref)
    path.write_bytes(bytes(out))


def write_docx(path: Path) -> None:
    def p(text: str, style: str | None = None) -> str:
        ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
        return f'<w:p>{ppr}<w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:p>'

    body = [p("HP-400 Commissioning Report", "Title"), p("Scope", "Heading1"),
            p("This report covers the installation and acceptance of press HP-400 at line 3.")]
    for i in range(1, 9):
        body += [p(f"Test {i}", "Heading2"),
                 p(f"Test {i} checked the {SUBSYSTEMS[i]} against the specification. The result was within tolerance.")]
    body += [p("Acceptance", "Heading1"),
             p("Commissioning engineer: R. Varga. The acceptance test passed on 3 March with a ram parallelism of 0.04 mm.")]
    doc = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
           '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
           + "".join(body) + "</w:body></w:document>")
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("_rels/.rels",
                   '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/document.xml", doc)


def write_xlsx(path: Path) -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Spare parts"
    ws.append(["Part number", "Description", "Price (EUR)", "Stock"])
    for i, s in enumerate(SUBSYSTEMS):
        ws.append([f"HK-{7000 + i * 37}", f"{s.title()} service kit", round(80 + i * 23.5, 2), 3 + i % 4])
    ws.append(["HK-7731", "Main cylinder seal kit", 412.50, 2])
    wb.create_sheet("Suppliers").append(["Supplier", "Lead time (days)"])
    wb["Suppliers"].append(["Nordhyd GmbH", 21])
    wb.save(path)


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    write_pdf(out / "HP-400 Maintenance Manual.pdf")
    for revision in REVISIONS:
        write_pdf(out / f"HP-400 Manual {revision.split(',')[0]}.pdf", revision)
    write_docx(out / "HP-400 Commissioning Report.docx")
    write_xlsx(out / "HP-400 Spare Parts.xlsx")
    print("written to", out)
