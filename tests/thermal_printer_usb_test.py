"""Tests for ThermalPrinter's USB transport (writing raw ESC/POS bytes to a
device node, e.g. /dev/usb/lp0) alongside the existing LAN socket path."""
from thermal_printer import ThermalPrinter


def test_print_ticket_writes_raw_bytes_to_usb_device(tmp_path):
    device = tmp_path / "fake_lp0"
    printer = ThermalPrinter(ip="", connection="usb", usb_path=str(device))

    success, message = printer.print_ticket("Zdravo svete")

    assert success, message
    data = device.read_bytes()
    assert b"Zdravo" in data or "Zdravo".encode("cp852") in data


def test_print_ticket_usb_missing_path_reports_error(tmp_path):
    missing = tmp_path / "no-such-dir" / "lp0"
    printer = ThermalPrinter(ip="", connection="usb", usb_path=str(missing))

    success, message = printer.print_ticket("test")

    assert not success
    assert "USB" in message


def test_test_connection_usb_checks_device_exists(tmp_path):
    device = tmp_path / "fake_lp0"
    device.write_bytes(b"")
    printer = ThermalPrinter(ip="", connection="usb", usb_path=str(device))

    ok, _ = printer.test_connection()
    assert ok

    missing_printer = ThermalPrinter(ip="", connection="usb", usb_path=str(tmp_path / "missing"))
    ok, _ = missing_printer.test_connection()
    assert not ok
