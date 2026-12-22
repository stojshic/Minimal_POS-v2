"""
Raw printing through the Windows print spooler (winspool.drv), addressed by
the printer's name as shown in Windows "Printers & scanners".

Uses ctypes rather than pywin32 so existing installs get it from a normal
update, with no extra package to install.
"""
import ctypes
from ctypes import wintypes
from typing import List, Tuple

PRINTER_ENUM_LOCAL = 0x2
PRINTER_ENUM_CONNECTIONS = 0x4


class _DocInfo1(ctypes.Structure):
    _fields_ = [
        ("pDocName", wintypes.LPWSTR),
        ("pOutputFile", wintypes.LPWSTR),
        ("pDatatype", wintypes.LPWSTR),
    ]


class _PrinterInfo4(ctypes.Structure):
    _fields_ = [
        ("pPrinterName", wintypes.LPWSTR),
        ("pServerName", wintypes.LPWSTR),
        ("Attributes", wintypes.DWORD),
    ]


def _winspool():
    lib = ctypes.WinDLL("winspool.drv", use_last_error=True)
    handle, dword, pdword = wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)
    signatures = {
        "OpenPrinterW": ([wintypes.LPWSTR, ctypes.POINTER(handle), ctypes.c_void_p], wintypes.BOOL),
        "ClosePrinter": ([handle], wintypes.BOOL),
        "StartDocPrinterW": ([handle, dword, ctypes.POINTER(_DocInfo1)], dword),
        "EndDocPrinter": ([handle], wintypes.BOOL),
        "StartPagePrinter": ([handle], wintypes.BOOL),
        "EndPagePrinter": ([handle], wintypes.BOOL),
        "WritePrinter": ([handle, ctypes.c_void_p, dword, pdword], wintypes.BOOL),
        "GetPrinterDriverW": ([handle, wintypes.LPWSTR, dword, ctypes.c_void_p, dword, pdword], wintypes.BOOL),
        "EnumPrintersW": ([dword, wintypes.LPWSTR, dword, ctypes.c_void_p, dword, pdword, pdword], wintypes.BOOL),
    }
    for name, (argtypes, restype) in signatures.items():
        func = getattr(lib, name)
        func.argtypes, func.restype = argtypes, restype
    return lib


def _check(result):
    if not result:
        raise ctypes.WinError(ctypes.get_last_error())
    return result


def _raw_datatype(lib, handle) -> str:
    """Version 4 (XPS-based) drivers only pass bytes through untouched as
    XPS_PASS; every older driver uses RAW."""
    needed = wintypes.DWORD()
    lib.GetPrinterDriverW(handle, None, 2, None, 0, ctypes.byref(needed))
    if needed.value < ctypes.sizeof(wintypes.DWORD):
        return "RAW"
    buffer = ctypes.create_string_buffer(needed.value)
    if not lib.GetPrinterDriverW(handle, None, 2, buffer, needed.value, ctypes.byref(needed)):
        return "RAW"
    driver_version = wintypes.DWORD.from_buffer(buffer).value  # DRIVER_INFO_2.cVersion
    return "XPS_PASS" if driver_version >= 4 else "RAW"


def list_printers() -> List[str]:
    """Names of all printers installed on this PC."""
    lib = _winspool()
    flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS
    needed, count = wintypes.DWORD(), wintypes.DWORD()
    lib.EnumPrintersW(flags, None, 4, None, 0, ctypes.byref(needed), ctypes.byref(count))
    if not needed.value:
        return []
    buffer = ctypes.create_string_buffer(needed.value)
    _check(lib.EnumPrintersW(flags, None, 4, buffer, needed.value, ctypes.byref(needed), ctypes.byref(count)))
    rows = ctypes.cast(buffer, ctypes.POINTER(_PrinterInfo4))
    return sorted(rows[i].pPrinterName for i in range(count.value))


def check_printer(name: str) -> Tuple[bool, str]:
    lib = _winspool()
    handle = wintypes.HANDLE()
    if not lib.OpenPrinterW(name, ctypes.byref(handle), None):
        return False, f"Windows štampač \"{name}\" nije pronađen: {ctypes.WinError(ctypes.get_last_error())}"
    lib.ClosePrinter(handle)
    return True, f"Windows štampač \"{name}\" je dostupan"


def print_raw(name: str, data: bytes, document_name: str = "MinimalPOS") -> None:
    """Queues ESC/POS bytes on the named printer. Raises OSError on failure.
    Success means Windows accepted the job, not that paper came out."""
    lib = _winspool()
    handle = wintypes.HANDLE()
    _check(lib.OpenPrinterW(name, ctypes.byref(handle), None))
    try:
        doc = _DocInfo1(document_name, None, _raw_datatype(lib, handle))
        _check(lib.StartDocPrinterW(handle, 1, ctypes.byref(doc)))
        try:
            _check(lib.StartPagePrinter(handle))
            written = wintypes.DWORD()
            _check(lib.WritePrinter(handle, data, len(data), ctypes.byref(written)))
            if written.value != len(data):
                raise OSError(f"poslato {written.value} od {len(data)} bajtova")
            _check(lib.EndPagePrinter(handle))
        finally:
            lib.EndDocPrinter(handle)
    finally:
        lib.ClosePrinter(handle)
