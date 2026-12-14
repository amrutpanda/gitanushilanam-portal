"""Build the single-sheet JNV contact workbook from public listings and campus totals."""

import re
from datetime import datetime
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.page import PageMargins

# The directory checksum fixes the campus numbers used by the reviewed spelling
# variants, display names and public contact corrections below.
CAMPUS_SPELLINGS = {
    "jnn bagudi": 440,
    "brh": 562,
    "jnv dii": 135,
    "jnv skt": 227,
    "akarap": 119,
    "karap": 119,
    "jnvkiphirenagaland": 429,
    "hoshiarpur82": 483,
    "dhantewada": 112,
    "uyjjain 02": 360,
    "ujjain02": 360,
    "mahasmundh": 123,
    "churahat": 356,
    "supgoan": 125,
    "nanadurbar 1": 381,
    "nadurbar 1": 381,
    "nundurbar 1": 381,
    "akkalkuwa 1": 381,
    "thrisssur": 306,
    "gaurigang": 556,
    "farrukhabab": 576,
    "c j hilli": 267,
    "jnvmalapuram": 302,
    "jalgoan": 375,
    "chh shambhaji nagar": 366,
    "nashik": 383,
    "bengalu rural": 264,
    "khaliba surguja": 130,
    "phalahi": 483,
    "kabiradham": 118,
    "surendranagara": 178,
    "kharakheri": 184,
}

CAMPUS_LOCATIONS = {
    ("punjab", "shahid bhagat singh nagar"): 494,
    ("punjab", "nawanshahr"): 494,
    ("punjab", "banga"): 494,
    ("punjab", "balachor"): 494,
    ("punjab", "tarn taran sahib"): 496,
    ("uttar pradesh", "bara banki"): 566,
    ("uttar pradesh", "khurja"): 570,
    ("uttar pradesh", "anupshahr"): 570,
    ("uttar pradesh", "noida"): 579,
    ("uttar pradesh", "rabupura"): 579,
    ("rajasthan", "bhilwara"): 504,
    ("rajasthan", "sirohi"): 527,
    ("rajasthan", "sardarshahr"): 508,
    ("chhattisgarh", "dongargarh"): 128,
    ("chhattisgarh", "durg"): 114,
    ("chhattisgarh", "kawardha"): 118,
    ("chhattisgarh", "pandaria"): 118,
    ("chhattisgarh", "basna"): 123,
    ("odisha", "soro"): 440,
    ("haryana", "yamunanagar"): 201,
    ("haryana", "jagadhri"): 201,
    ("haryana", "radaur"): 201,
    ("haryana", "chhachhrauli"): 201,
    ("gujarat", "sankheda"): 155,
    ("maharashtra", "erandol"): 375,
    ("odisha", "chandbali"): 442,
    ("odisha", "brahmapur"): 449,
    ("andhra pradesh", "kavali"): 12,
    ("arunachal pradesh", "tirap"): 32,
}

CAMPUS_LABELS = {
    4: "Anantapur",
    13: "Prakasam I, Ongole",
    29: "Namsai",
    51: "Kamrup Rural, Rangia",
    52: "Kamrup Metro",
    115: "Gariaband",
    125: "Narayanpur",
    130: "Surguja",
    131: "Sukma I",
    133: "Silvassa",
    143: "South West Delhi, Jaffarpur Kalan",
    155: "Chhota Udepur",
    156: "Dahod I, Kharedi",
    158: "Dang, Saputara",
    171: "Panchmahal",
    186: "Hisar",
    192: "Nuh",
    193: "Mahendragarh",
    208: "Lahaul and Spiti",
    211: "Sirmaur",
    236: "Leh",
    264: "Bengaluru Rural",
    265: "Bengaluru Urban",
    267: "Ballari, Chikkajogihalli",
    293: "Yadgir",
    306: "Thrissur",
    333: "Jhabua II, Thandla",
    345: "Ratlam I, Kalukheda",
    360: "Ujjain II, Khachrod",
    366: "Chhatrapati Sambhajinagar",
    381: "Nandurbar I, Akkalkuwa",
    383: "Nashik",
    384: "Dharashiv (Osmanabad)",
    400: "Imphal East",
    404: "Kakching (Thoubal)",
    405: "Ukhrul I, Ramva",
    407: "Imphal West",
    415: "South West Garo Hills",
    428: "Dimapur, Niuland",
    456: "Khordha",
    459: "Malkangiri II, Belimela",
    464: "Kandhamal, Phulbani",
    475: "Amritsar II, Bhillowal",
    494: "SBS Nagar, Pojewal",
    496: "Tarn Taran",
    502: "Pachpadra, Barmer",
    536: "Kumuram Bheem Asifabad",
    539: "Nagarkurnool, Vattem",
    546: "Gomati",
    548: "North Tripura, Dharmanagar",
    556: "Amethi, Gauriganj",
    562: "Bahraich",
    570: "Bulandshahr",
    579: "Gautam Buddha Nagar",
    616: "Sambhal",
    618: "Bhadohi, Gyanpur",
    622: "Siddharthnagar",
}

STATE_LABELS = {
    "dadra nagar haveli daman diu": "Dadra and Nagar Haveli and Daman and Diu",
    "jammu kashmir": "Jammu and Kashmir",
}

SHILLONG_NOTICE = (
    "https://img2.rojgarlive.com/rlmain/2026/04/"
    "nvs-teaching-and-non-teaching-recruitment-2026-69e0bcb27bfa344049471.pdf#page=18"
)
SCHOOL_EMAILS = {
    29: ("jnvnamsai@gmail.com", SHILLONG_NOTICE),
    45: ("jnvdibrugarh@gmail.com", SHILLONG_NOTICE),
    51: ("jnvkamrupr@gmail.com", SHILLONG_NOTICE),
    215: (
        "jnvbandipora@gmail.com",
        "https://schooljobsinindia.com/schools/jawahar-navodaya-vidyalaya-bandipora-madar-bandipora-0151",
    ),
}

SCHOOL_PHONES = {
    112: (
        "07856-248211",
        "https://www.indiastudychannel.com/schools/62825-jawahar-navodaya-vidyalaya-dantewada",
    ),
    158: (
        "02631-237380",
        "https://gccjobinfo.com/pm-shri-jnv-dang-recruitment-2026/",
    ),
    313: (
        "07632-254223",
        "https://balaghat.nic.in/en/public-utility/jawahar-navodaya-vidyalaya/",
    ),
    438: (
        "0369-2218268",
        "https://www.edustoke.com/residential/zunheboto/jawahar-navodaya-vidyalaya-zunheboto",
    ),
    449: (
        "0680-2621128",
        "https://jnvstprep.com/jnv/jnv-ganjam/",
    ),
    496: (
        "01859-222012",
        "https://jnvstprep.com/jnv/jnv-tarn-taran-2/",
    ),
    502: (
        "02988-281210",
        "https://www.worldalumninetwork.com/india/rajasthan/barmer/jnv-barmer/",
    ),
    565: (
        "05192-290152",
        "https://banda.nic.in/public-utility/jawahar-navoday-vidyalay-duredi-banda/",
    ),
    566: (
        "05244-294148",
        "https://naukriconnect.com/nvs/jawahar-navodaya-vidyalaya-barabanki/",
    ),
    568: (
        "05542-208333",
        "https://schoolsearchlist.com/school/21483",
    ),
}


def contact_row(key, school, state, students, directory_url):
    name = "JNV " + CAMPUS_LABELS.get(key, school["district"])
    directory = f"{directory_url}#page={school['page']}"
    email, email_source = SCHOOL_EMAILS.get(
        key, (next(iter(school["email"]), ""), school.get("email_source", directory))
    )
    # Prefer a complete office number. Some listings also contain extensions.
    phones = school["phone"].split(",")
    first = phones[1] if key == 419 and len(phones) > 1 else phones[0]
    first = first.strip().replace("- ", "-").replace(" ", "-")
    first = {264: "080-27626781", 607: "0591-2241030"}.get(key, first)
    phone, phone_source = SCHOOL_PHONES.get(key, (first, directory))
    if not re.fullmatch(r"0?\d{10}", re.sub(r"\D", "", phone)):
        phone = None
    email = email.lower()
    if email.endswith("@gmail.com") and not re.fullmatch(r"[a-z0-9.]+@gmail\.com", email):
        email = ""
    values = [name, STATE_LABELS.get(state, state.title()), students, email or None, phone]
    return values, directory, email_source, phone_source


def note(cell, body):
    cell.comment = Comment(body, "Gitanushilanam 2026")
    cell.comment.width = 340
    cell.comment.height = 96


def write_workbook(records, output):
    book = Workbook()
    ws = book.active
    ws.title = "JNV schools"
    today = datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%d %B %Y")
    book.properties.creator = "Gitanushilanam 2026"
    book.properties.title = f"JNV school contacts and registered students • {today}"
    ws.sheet_view.showGridLines = False
    ws.sheet_view.zoomScale = 90
    ws.freeze_panes = "B2"
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.sheet_properties.tabColor = "0C665E"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:1"
    ws.page_margins = PageMargins(left=.3, right=.3, top=.55, bottom=.55, header=.25, footer=.25)
    ws.oddHeader.center.text = f"Gitanushilanam 2026  •  JNV schools  •  {today}"
    ws.oddFooter.left.text = "Registered students include Sub-Junior, Junior and Senior"
    ws.oddFooter.right.text = "&P / &N"
    for letter, width in zip("ABCDE", [42, 29, 24, 43, 21]):
        ws.column_dimensions[letter].width = width
    ws.append(["School", "State / UT", "Registered students", "School email", "Phone"])
    ws.row_dimensions[1].height = 32
    for cell in ws[1]:
        cell.font = Font(name="Calibri", size=12, bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="10574E")
        cell.alignment = Alignment(vertical="center", horizontal="center" if cell.column == 3 else "left")
    note(ws["C1"], "One registration per student in Sub-Junior, Junior or Senior. Generic JNV entries "
         "use the city and state when these identify a single campus. Exact public school email and "
         "location matches also count. Ambiguous entries are excluded.")
    note(ws["E1"], "One published school or principal number per campus. Office landlines are preferred.")
    note(ws["A1"], "Select a school name for its 2023–24 JNV directory page. Other sources appear in cell notes.")
    for i, record in enumerate(sorted(records, key=lambda item: (item[0][1], item[0][0])), 2):
        values, directory, email_source, phone_source = record
        ws.append(values)
        ws.cell(i, 1).hyperlink = directory
        ws.row_dimensions[i].height = 37 if len(values[1]) > 26 or len(values[0]) > 37 else 23
        for cell in ws[i]:
            count = cell.column == 3
            if not count and cell.value is not None:
                cell.data_type = "s"
            cell.number_format = "#,##0" if count else "@"
            color = "14605F" if cell.column in (1, 3) else "192F41"
            cell.font = Font(name="Calibri", size=11, bold=count, color=color)
            shades = ("E1F3EE", "EAF8F3") if count else ("F2F7F8", "FFFFFF")
            cell.fill = PatternFill("solid", fgColor=shades[i % 2])
            cell.alignment = Alignment(vertical="center", horizontal="center" if count else "left",
                                       indent=0 if count else 1, wrap_text=cell.column in (1, 2))
        for column, source in [(4, email_source), (5, phone_source)]:
            if source != directory:
                note(ws.cell(i, column), source)
        if values[2] == 0:
            note(ws.cell(i, 3), "Only Youth / Adult registrations were linked to this school.")
        if not values[3] and not values[4]:
            note(ws.cell(i, 1), "No reliable direct school contact was found.")
    ws.auto_filter.ref = ws.dimensions
    ws.print_area = ws.dimensions
    book.save(output / "JNV schools - shareable.xlsx")
