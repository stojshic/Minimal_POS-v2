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


def test_usb_on_windows_goes_through_spooler_not_a_file(tmp_path, monkeypatch):
    jobs = []
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr("thermal_printer.sys.platform", "win32")
    monkeypatch.setattr("thermal_printer.windows_printer.print_raw", lambda name, data: jobs.append((name, data)))

    success, message = ThermalPrinter(ip="", connection="usb", usb_path="pos80").print_ticket("Zdravo")

    assert success, message
    assert jobs[0][0] == "pos80"
    assert b"Zdravo" in jobs[0][1]
    assert not (tmp_path / "pos80").exists()


def test_usb_on_windows_reports_spooler_error(monkeypatch):
    def fail(name, data):
        raise OSError("The printer name is invalid.")

    monkeypatch.setattr("thermal_printer.sys.platform", "win32")
    monkeypatch.setattr("thermal_printer.windows_printer.print_raw", fail)

    success, message = ThermalPrinter(ip="", connection="usb", usb_path="nema").print_ticket("x")

    assert not success
    assert "invalid" in message
