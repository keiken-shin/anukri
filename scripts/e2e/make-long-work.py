"""Make the test documents of long work (T11.31): a standard of 112 pages with 24
rules, and a manual of 128 pages that does not meet 8 of them. All invented.

    python scripts/e2e/make-long-work.py <output folder>
"""

import importlib
import sys
from pathlib import Path

make = importlib.import_module("make-fixtures")

TOPICS = [
    "list of effective pages", "amendment record sheet", "safety summary", "list of illustrations",
    "leading particulars table", "controls and indicators", "start-up procedure", "shut-down procedure",
    "fault finding table", "lubrication chart", "torque table", "storage conditions", "transport instructions",
    "battery servicing", "cable connection list", "spare parts list", "warranty terms", "cleaning agents",
    "fuse ratings", "firmware update steps", "calibration interval", "performance report form",
    "disposal instructions", "glossary of terms",
]
# Rules that the manual does not meet. `long-work.mjs` has the same list.
MISSING = {0, 1, 4, 9, 13, 17, 21, 22}

RULES = {
    4 * i + 7: f"REQUIREMENT R-{i + 1:02d}. The handbook shall contain a {t}. A handbook without a {t} is not compliant with this standard."
    for i, t in enumerate(TOPICS)
}
SECTIONS = {
    5 + 7 * k: f"This section is the {TOPICS[i]} of the trainer. It is complete and approved for users of the trainer."
    for k, i in enumerate(i for i in range(len(TOPICS)) if i not in MISSING)
}


def filler(n):
    out = []
    for i in range(20):
        subsystem = make.SUBSYSTEMS[(n * 3 + i) % 12]
        action = make.ACTIONS[(n * 5 + i) % 8].format(s=subsystem, t=(n + i) % 9 + 1, m=10 + (n + i) % 7 * 5)
        out.append(f"{n}.{i + 1} {action} See note {n * 20 + i}.")
    return out


def page(heading, n, body, special):
    lines = [heading, ""] + body
    if n in special:
        lines = lines[:9] + [""] + make.wrap(special[n], 95) + [""] + lines[9:]
    return lines + ["", f"Page {n} of {make.PAGES}"]


def standard(n, revision=""):
    return page(f"HS 0251 Handbook Standard - Clause {n}", n, filler(n), RULES)


def manual(n, revision=""):
    return page(f"T-90 Trainer User Manual - Section {n}", n, filler(n + 3), SECTIONS)


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for name, pages, lines in (
        ("Handbook Standard HS 0251.pdf", 112, standard),
        ("T-90 Trainer User Manual.pdf", 128, manual),
    ):
        make.PAGES, make.page_lines = pages, lines
        make.write_pdf(out / name)
