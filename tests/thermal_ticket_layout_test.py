"""The bytes a thermal printer gets: text size, and paper feed before the cut."""
import pytest

from receipt_printer import OrderTicketPrinter
from thermal_printer import ESCPOSCommands as Esc, ThermalPrinter

ORDER = {"item_name": "Šećer ugostiteljski", "quantity": 1, "unit_price": 2.0, "total_price": 2.0, "item_type": "food"}


@pytest.fixture
def send(tmp_path):
    def run(text, width=48, **options):
        device = tmp_path / "lp0"
        assert ThermalPrinter("", width=width, connection="usb", usb_path=str(device)).print_ticket(text, **options)[0]
        return device.read_bytes()
    return run


@pytest.mark.parametrize("large", [True, False])
def test_ticket_end_is_fed_past_the_cutter(send, large):
    data = send("A\nKRAJ", large=large)
    assert data.endswith(Esc.FEED_LINES + b"\x06" + Esc.CUT_PAPER_PARTIAL)
    assert data.index(b"KRAJ\n") < data.index(Esc.FEED_LINES)


@pytest.mark.parametrize("width", [32, 48])
def test_bill_is_large_and_keeps_every_line(send, width):
    ticket = OrderTicketPrinter(width).generate_bill_ticket("Sto 1", [ORDER], "admin")
    data = send(ticket, width)
    body = data[data.index(Esc.LARGE_TITLE):]  # the title comes first, no rule above it
    assert data[:-len(body)].count(b"=") == 0
    assert body.startswith(Esc.LARGE_TITLE + "PREDRAČUN".center(width // 2).rstrip().encode("cp852") + b"\n")
    for line in ticket.split("\n")[2:]:
        if line.strip("=- "):
            assert Esc.LARGE_TEXT + line.encode("cp852") + b"\n" in body
        elif line:
            assert Esc.NORMAL_SIZE + line.encode("cp852") + b"\n" in body


def test_title_too_long_for_double_width_stays_on_one_line(send):
    data = send("=" * 32 + "\nSTORNO - PORUDŽBINA\n" + "=" * 32 + "\nx", 32)
    assert Esc.LARGE_TITLE not in data and Esc.LARGE_TEXT + b" " * 6 + b"STORNO" in data


def test_reports_are_printed_as_they_are(send):
    text = "=" * 48 + "\nIZVEŠTAJ\n" + "=" * 48
    data = send(text, large=False)
    assert text.encode("cp852") in data and Esc.LARGE_TEXT not in data
