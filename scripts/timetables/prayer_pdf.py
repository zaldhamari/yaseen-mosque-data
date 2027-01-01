"""Extract labelled prayer-grid cells from the publishers’ PDFs."""
import io
import json
import re
import sys

import pdfplumber


def read_waikato(data):
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        if len(pdf.pages) != 1:
            raise ValueError("Expected one Waikato timetable page")
        page = pdf.pages[0]
        text = page.extract_text()
        title = re.search(r"Salaat timetable\s+([A-Za-z]+ \d{4})\b", text)
        friday = re.search(r"^Friday khutbah starts at\s+(\d{1,2}:\d{2}\s*[ap]m)$", text, re.M | re.I)
        tables = [table for table in page.find_tables() if len(table.rows) >= 30]
        if not title or not friday or not re.search(r"921 Heaphy terrace Hamilton", text, re.I):
            raise ValueError("Unrecognised Waikato timetable title, address or Friday time")
        if len(tables) != 1:
            raise ValueError("Expected one labelled Waikato timetable grid")
        table = tables[0]
        # The first date row has visible boundaries for every logical column.
        date_row = sorted(cell for cell in table.rows[2].cells if cell and cell[2] - cell[0] > 20)
        if len(date_row) != 14:
            raise ValueError("Unrecognised Waikato timetable columns")

        words = page.extract_words()
        rows = []
        for row in table.rows[1:]:
            row_cells = [cell for cell in row.cells if cell]
            top = min(cell[1] for cell in row_cells)
            bottom = max(cell[3] for cell in row_cells)
            row_words = [
                word for word in words if top < (word["top"] + word["bottom"]) / 2 < bottom
            ]
            rows.append([
                " ".join(word["text"] for word in row_words if x0 < (word["x0"] + word["x1"]) / 2 < x1)
                for x0, _, x1, _ in date_row
            ])
        return {"title": title[1], "friday": friday[1], "rows": rows}


def read_ghausia(data):
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        if len(pdf.pages) != 1:
            raise ValueError("Expected one Ghausia timetable page")
        page = pdf.pages[0]
        text = page.extract_text()
        title = re.search(r"^Salaat T\s*ijden voor ([A-Za-z]+ \d{4})$", text, re.M)
        if not title or "Boudewijnstraat 57" not in text:
            raise ValueError("Unrecognised Ghausia timetable heading or address")
        tables = [table for table in page.extract_tables() if len(table) >= 29]
        if len(tables) != 1:
            raise ValueError("Expected one Ghausia timetable grid")
        return {"title": title[1], "rows": tables[0]}


if __name__ == "__main__":
    parsers = {"waikato": read_waikato, "ghausia": read_ghausia}
    print(json.dumps(parsers[sys.argv[1]](sys.stdin.buffer.read())))
